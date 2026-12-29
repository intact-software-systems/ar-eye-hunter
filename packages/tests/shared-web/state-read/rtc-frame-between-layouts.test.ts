import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import {
    RTC_ROOM_LAYOUT_PROMOTION_AWAITED_REASON,
    RTC_ROOM_NAMED_LAYOUT_AWAITED_REASON
} from '@shared/multicast/room-authority/resolve-rtc-room-edge-denial.ts';
import { setGroupStateSnapshot } from '@shared/repository/group-state-snapshots-repository.ts';

import { advanceUntil, drainUntil } from '../../shared/advance-until.ts';
import { readCopies } from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { openConnectedRtcPage } from '../connection/connected-rtc-page-fixture.ts';
import {
    CHAIN,
    CHAIN_BY_G,
    changeRoomPresence,
    createFrame,
    createLayout,
    createOrderedFrame,
    createReceiptedFrame,
    createRelayedFrames,
    createRelayHolding,
    createRoom,
    createServerRoom,
    createTrackFrame,
    CURRENT,
    EARLIER,
    exchangeWithRelay,
    FRAME_TYPE_ID,
    HELD,
    isFrame,
    LATER,
    LAYOUT_DELAY_MS,
    openPage,
    openPageAwaitingTheChain,
    readAcceptedLayoutRevision,
    readNackedMsgIds,
    readResourceId,
    receiveBeforeLayout,
    receiveLayout,
    receiveReplacingLayout,
    receiveRoom,
    renewRoomLeases,
    REPLACED_LAYOUT_OVERLAP_MS,
    REPLACING,
    SESSION_IDS,
    settle
} from './rtc-frame-between-layouts-fixture.ts';

/** More than one neighbour's frames may wait for the layout. */
const STEADY_FRAMES = 106;

describe('a frame that reaches a page between two room layouts', () => {
    beforeEach(() => {
        // The server clock runs on `performance`; fake-indexeddb completes its requests on `setImmediate`, which stays real.
        vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it('is handed to the app once and forwarded to the page behind once the replacing layout is there', async () => {
        const [frame] = await createRelayedFrames('b', [createFrame('frame-130')]);
        const page = await openPageAwaitingTheChain();

        await receiveBeforeLayout(page, frame!, 'b');
        const admissionsBeforeLayout = page.readAdmissionReasons(frame!);
        await receiveReplacingLayout(page);

        expect(readAcceptedLayoutRevision()).toEqual(REPLACING);
        expect(
            { delivered: readCopies(page.delivered, frame!), forwarded: readCopies(page.readSent('d'), frame!) },
            `The page's admissions before the layout arrived: ${admissionsBeforeLayout.join(' / ')}`
        ).toEqual({ delivered: 1, forwarded: 1 });
    });

    it('is handed over and forwarded once the room is read, before the replacing layout, when the page holds its neighbour', async () => {
        const [frame] = await createRelayedFrames('b', [createFrame('frame-130')]);
        const page = await openPage({ revision: HELD, tree: CHAIN, openPeerIds: ['b', 'd'] });
        page.server.state = createServerRoom(CURRENT, REPLACING);

        await receiveBeforeLayout(page, frame!, 'b');

        expect(readAcceptedLayoutRevision()).toEqual(HELD);
        expect({ delivered: readCopies(page.delivered, frame!), forwarded: readCopies(page.readSent('d'), frame!) }).toEqual({ delivered: 1, forwarded: 1 });
    });

    it('is let in, one of a latest-wins track, before every newer one that arrives while the frames that waited are judged', async () => {
        const frames = await createRelayedFrames('b', Array.from({ length: STEADY_FRAMES }, (_, index) => createTrackFrame(index + 1)));
        const page = await openPageAwaitingTheChain();
        page.server.state = { ...page.server.state, isLayoutReadable: false };
        const waited = frames.slice(0, 40);
        waited.forEach((frame) => page.startReceive(frame, 'b'));
        await drainUntil(() => waited.every((frame) => page.readAdmissionReasons(frame).length > 0));
        await settle();

        await page.receiveLayout(createLayout(REPLACING, CHAIN));
        await drainUntil(() => page.readAdmissionReasons(frames[0]!).includes('admitted'));
        frames.slice(40).forEach((frame) => page.startReceive(frame, 'b'));
        await drainUntil(() => page.readAdmissionReasons(frames.at(-1)!).includes('admitted'), STEADY_FRAMES * 4);
        await settle();

        expect(frames.map((frame) => page.readAdmissionReasons(frame).at(-1))).toEqual(frames.map(() => 'admitted'));
    }, 60_000);

    it('is stated as expired when it expires while it waits for its turn', async () => {
        const waited = await createRelayedFrames('b', Array.from({ length: 40 }, (_, index) => createFrame(`frame-${index}`)));
        const page = await openPageAwaitingTheChain();
        const [expiring] = await createRelayedFrames('b', [createFrame('expiring', { ttlMs: LAYOUT_DELAY_MS })]);
        page.server.state = { ...page.server.state, isLayoutReadable: false };
        waited.forEach((frame) => page.startReceive(frame, 'b'));
        await drainUntil(() => waited.every((frame) => page.readAdmissionReasons(frame).length > 0));

        await page.receiveLayout(createLayout(REPLACING, CHAIN));
        await drainUntil(() => page.readAdmissionReasons(waited[0]!).includes('admitted'));
        page.startReceive(expiring!, 'b');
        vi.advanceTimersByTime(LAYOUT_DELAY_MS);
        await drainUntil(() => page.readAdmissionReasons(expiring!).length > 0);

        expect(page.readAdmissionReasons(expiring!)).toEqual(['expired']);
    });

    it('is judged by the room as it is at its turn when its sender leaves between two turns', async () => {
        const frames = Array.from({ length: 40 }, (_, index) => createFrame(`frame-${index}`));
        const copies = await createRelayedFrames('b', frames);
        const page = await openPageAwaitingTheChain();
        page.server.state = { ...page.server.state, isLayoutReadable: false };
        copies.forEach((copy) => page.startReceive(copy, 'b'));
        await drainUntil(() => frames.every((frame) => page.readAdmissionReasons(frame).length > 0));
        const readAdmitted = (): readonly ALMessage[] => frames.filter((frame) => page.readAdmissionReasons(frame).includes('admitted'));

        await page.receiveLayout(createLayout(REPLACING, CHAIN));
        await drainUntil(() => readAdmitted().length > 0);
        const beforeTheSenderLeft = readAdmitted();
        setGroupStateSnapshot(createRoom(LATER, REPLACING, SESSION_IDS.filter((sessionId) => sessionId !== 'a')));
        await settle();

        expect(beforeTheSenderLeft.length).toBeLessThan(frames.length);
        expect(readAdmitted()).toEqual(beforeTheSenderLeft);
    });

    it.each([
        { connection: 'is replaced', isReopened: true },
        { connection: 'ends', isReopened: false }
    ])('is handed to the app when its neighbour\'s connection $connection between two turns', async ({ isReopened }) => {
        const receipted = createReceiptedFrame();
        const frames = [...Array.from({ length: 49 }, (_, index) => createFrame(`frame-${index}`)), receipted];
        const copies = await createRelayedFrames('b', frames);
        const page = await openPageAwaitingTheChain();
        page.server.state = { ...page.server.state, isLayoutReadable: false };
        const waited = copies.slice(0, 40);
        waited.forEach((copy) => page.startReceive(copy, 'b'));
        await drainUntil(() => waited.every((copy) => page.readAdmissionReasons(copy).length > 0));
        const countAdmitted = (): number => frames.filter((frame) => page.readAdmissionReasons(frame).includes('admitted')).length;

        await page.receiveLayout(createLayout(REPLACING, CHAIN));
        await drainUntil(() => countAdmitted() > 0);
        copies.slice(40).forEach((copy) => page.startReceive(copy, 'b'));
        await drainUntil(() => countAdmitted() > 2);
        expect(countAdmitted()).toBeLessThan(waited.length);
        page.removePeer('b');
        if (isReopened) {
            await page.openPeer('b');
        }
        await drainUntil(() => page.delivered.length === frames.length);

        expect(page.delivered.map((message) => message.id.msgId).sort()).toEqual(frames.map((frame) => frame.id.msgId).sort());
    });

    it('is forwarded once to a neighbour whose channel opens only after the replacing layout is there', async () => {
        const [frame] = await createRelayedFrames('b', [createFrame('frame-130')]);
        const page = await openPageAwaitingTheChain(['b']);

        await receiveBeforeLayout(page, frame!, 'b');
        await receiveReplacingLayout(page);
        await page.openPeer('d');
        await settle();

        expect({ delivered: readCopies(page.delivered, frame!), forwarded: readCopies(page.readSent('d'), frame!) }).toEqual({ delivered: 1, forwarded: 1 });
    });

    it('is handed to the app once when its neighbour sends further copies before and after the layout', async () => {
        const [frame] = await createRelayedFrames('b', [createFrame('frame-130')]);
        const page = await openPageAwaitingTheChain();

        await receiveBeforeLayout(page, frame!, 'b');
        page.startReceive(frame!, 'b');
        await receiveReplacingLayout(page);
        page.startReceive(frame!, 'b');
        await settle();

        expect(readCopies(page.delivered, frame!)).toBe(1);
    });

    it('is confirmed only once the app has it when its neighbour sends a further copy while the first one waits', async () => {
        const [frame] = await createRelayedFrames('b', [createReceiptedFrame()]);
        const page = await openPageAwaitingTheChain();
        const readReceipts = (sent: readonly ALMessage[]): readonly ALMessage[] => sent.filter((message) => parseALControlMessage(message)?.type === 'ack');

        await receiveBeforeLayout(page, frame!, 'b');
        await receiveBeforeLayout(page, frame!, 'b');
        expect({ delivered: page.delivered, receipts: readReceipts(page.readSent('b')) }).toEqual({ delivered: [], receipts: [] });
        await receiveReplacingLayout(page);

        expect(readCopies(page.delivered, frame!)).toBe(1);
        expect(readReceipts(page.readSentBeforeDelivery(frame!))).toEqual([]);
        expect(readReceipts(page.readSent('b')).length).toBeGreaterThan(0);
    });

    it('is not handed over late when it expired before the layout arrived', async () => {
        const page = await openPageAwaitingTheChain();
        const [expiring, next] = await createRelayedFrames('b', [
            createFrame('frame-130', { ttlMs: LAYOUT_DELAY_MS }),
            createFrame('frame-131')
        ]);
        page.server.state = { ...page.server.state, isLayoutReadable: false };

        await receiveBeforeLayout(page, expiring!, 'b');
        const reasonsBeforeLayout = page.readAdmissionReasons(expiring!);
        await receiveReplacingLayout(page);
        page.startReceive(next!, 'b');
        await settle();

        expect(reasonsBeforeLayout).toHaveLength(2);
        expect(page.readAdmissionReasons(expiring!)).toEqual(reasonsBeforeLayout);
        expect(page.delivered.map(readResourceId)).toEqual(['frame-131']);
        expect(page.readSent('d').map(readResourceId)).toEqual(['frame-131']);
    });

    it('is not handed over when neither the replacing layout nor the one it replaced makes its neighbour one of the page', async () => {
        const [stranger] = await createRelayedFrames('g', [createFrame('frame-130')]);
        const [next] = await createRelayedFrames('b', [createFrame('frame-131')]);
        const page = await openPage({ revision: EARLIER, tree: CHAIN_BY_G, openPeerIds: ['g', 'd'] });
        page.server.state = createServerRoom(HELD, HELD);
        await receiveRoom(page);
        await receiveLayout(page, HELD);
        await page.openPeer('b');
        await vi.advanceTimersByTimeAsync(REPLACED_LAYOUT_OVERLAP_MS + 1);
        page.server.state = createServerRoom(CURRENT, REPLACING);
        await receiveRoom(page);

        await receiveBeforeLayout(page, stranger!, 'g');
        await receiveReplacingLayout(page);
        page.startReceive(next!, 'b');
        await settle();

        expect(page.readAdmissionReasons(stranger!)).toEqual([
            `not-yet-in-sync: ${RTC_ROOM_NAMED_LAYOUT_AWAITED_REASON}`,
            `not-yet-in-sync: ${RTC_ROOM_NAMED_LAYOUT_AWAITED_REASON}`,
            'unauthorized'
        ]);
        expect(page.delivered.map(readResourceId)).toEqual(['frame-131']);
        expect(page.readSent('d').map(readResourceId)).toEqual(['frame-131']);
    });

    it('is handed over and forwarded over the held layout when a newer layout than the named one arrives', async () => {
        const [fromHeld] = await createRelayedFrames('b', [createFrame('frame-140')]);
        const [fromNew] = await createRelayedFrames('g', [createFrame('frame-141')]);
        const page = await openPage({ revision: HELD, tree: CHAIN, openPeerIds: ['b', 'd'] });
        page.server.state = { ...createServerRoom(CURRENT, REPLACING), isLayoutReadable: false };
        await receiveRoom(page);
        expect(readAcceptedLayoutRevision()).toEqual(HELD);

        page.startReceive(fromHeld!, 'b');
        const byGAlone = createLayout(LATER, { a: ['b', 'g'], b: ['a', 'd'], d: ['b'], g: ['a', 'y'], y: ['g'] });
        await page.receiveLayout(byGAlone);
        await settle();
        await page.openPeer('g');
        page.server.state = {
            snapshot: createRoom({ groupRevision: 23, presenceRevision: 16 }, LATER),
            planned: byGAlone,
            accepted: byGAlone,
            isLayoutReadable: true,
            roomReadAnswered: Promise.resolve()
        };
        await receiveRoom(page);
        await settle();
        page.startReceive(fromNew!, 'g');
        await settle();

        expect(readAcceptedLayoutRevision()).toEqual(LATER);
        expect(page.delivered.map(readResourceId)).toEqual(['frame-140', 'frame-141']);
        expect(page.readSent('d').filter(isFrame).map(readResourceId)).toEqual(['frame-140', 'frame-141']);
    });

    it('is not handed over when its sender left the room before the layout arrived', async () => {
        const [frame] = await createRelayedFrames('b', [createFrame('frame-130')]);
        const page = await openPageAwaitingTheChain();
        page.server.state = { ...page.server.state, isLayoutReadable: false };

        await receiveBeforeLayout(page, frame!, 'b');
        page.server.state = createServerRoom(LATER, REPLACING, SESSION_IDS.filter((sessionId) => sessionId !== 'a'));
        await receiveRoom(page);
        await receiveReplacingLayout(page);

        expect(readAcceptedLayoutRevision()).toEqual(REPLACING);
        expect(page.delivered).toEqual([]);
        expect(page.readSent('d')).toEqual([]);
    });

    it('is judged again when the room changes and at no other time, each frame NACKed at each refusal and all read for once', async () => {
        const frames = await createRelayedFrames('b', ['1', '2', '3', '4', '5'].map((id) => createFrame(id)));
        const page = await openPageAwaitingTheChain();
        const roomRead = Promise.withResolvers<void>();
        page.server.state = { ...page.server.state, roomReadAnswered: roomRead.promise };

        frames.forEach((frame) => page.startReceive(frame, 'b'));
        await advanceUntil(() => frames.every((frame) => page.readAdmissionReasons(frame).length === 1));
        roomRead.resolve();
        await advanceUntil(() => frames.every((frame) => page.readAdmissionReasons(frame).length === 2));
        const reasonsBeforeLayout = frames.map((frame) => page.readAdmissionReasons(frame));
        await vi.advanceTimersByTimeAsync(LAYOUT_DELAY_MS * 5);
        expect(frames.map((frame) => page.readAdmissionReasons(frame))).toEqual(reasonsBeforeLayout);
        await receiveReplacingLayout(page);

        expect(page.delivered.map(readResourceId).sort()).toEqual(['1', '2', '3', '4', '5']);
        // All five were refused while the one read ran.
        expect(page.readRoomReadCount()).toBe(1);
        expect([...readNackedMsgIds(page, 'b')].sort())
            .toEqual(frames.flatMap((frame) => [frame.id.msgId, frame.id.msgId]).sort());
        expect(frames.map((frame) => page.readAdmissionReasons(frame).at(-1))).toEqual(frames.map(() => 'admitted'));
    });

    it.each(
        [
            { change: 'heartbeats renew the leases of its room', changeRoom: renewRoomLeases },
            { change: 'the presence of its room changes', changeRoom: changeRoomPresence }
        ]
    )('is neither judged again nor NACKed again while $change', async ({ changeRoom }) => {
        const frames = await createRelayedFrames('b', ['1', '2', '3'].map((id) => createFrame(id)));
        const page = await openPageAwaitingTheChain();
        for (const frame of frames) {
            await receiveBeforeLayout(page, frame, 'b');
        }
        const nackedMsgIds = readNackedMsgIds(page, 'b');

        for (let change = 0; change < 10; change += 1) {
            await vi.advanceTimersByTimeAsync(100);
            changeRoom();
            await settle();
        }

        expect(readNackedMsgIds(page, 'b')).toEqual(nackedMsgIds);
        expect(frames.map((frame) => page.readAdmissionReasons(frame).length)).toEqual([2, 2, 2]);
        await receiveReplacingLayout(page);
        expect(page.delivered.map(readResourceId).sort()).toEqual(['1', '2', '3']);
    });

    it('has the room read once when the page lacks the layout alone, and waits on when the read does not bring it', async () => {
        const [frame] = await createRelayedFrames('b', [createFrame('frame-130')]);
        const page = await openPageAwaitingTheChain();

        await receiveBeforeLayout(page, frame!, 'b');
        await receiveReplacingLayout(page);

        expect(page.delivered.map(readResourceId)).toEqual(['frame-130']);
        expect(page.readRoomReadCount()).toBe(1);
        expect(readNackedMsgIds(page, 'b')).toEqual([frame!.id.msgId, frame!.id.msgId]);
    });

    it.each([
        { gapMs: 600, copies: 1 },
        // The relay's own receipt schedule sends the frame again about every two seconds until it hears an ACK.
        { gapMs: 3_000, copies: 2 }
    ])('is acknowledged and sent no more after a gap of $gapMs ms when its relay awaits a receipt', async ({ gapMs, copies }) => {
        const page = await openPageAwaitingTheChain();
        const relay = await createRelayHolding('b', [createReceiptedFrame()]);
        const [frame] = await relay.readSent('y');
        const exchange = { page, relay, carried: { toPage: 0, toRelay: 0 } };

        await exchangeWithRelay(exchange, gapMs);
        await drainUntil(() => readNackedMsgIds(page, 'b').length === copies + 1);
        expect(page.delivered).toEqual([]);
        await receiveLayout(page, REPLACING);
        await exchangeWithRelay(exchange, 6_000);

        expect(readCopies(page.delivered, frame!)).toBe(1);
        expect(readCopies(await relay.readSent('y'), frame!)).toBe(copies);
        expect(page.readSent('b').map((message) => parseALControlMessage(message)?.type)).toEqual([
            // One for each copy that arrived, and one for the first when the read of the room did not bring the layout.
            ...Array.from({ length: copies + 1 }, () => 'nack'),
            'ack'
        ]);
    });

    it('waits for the promotion of the planned layout that names its neighbour', async () => {
        const planned = createLayout(REPLACING, CHAIN_BY_G);
        const held = createLayout(HELD, CHAIN);
        const [frame] = await createRelayedFrames('g', [createFrame('frame-130', { minSnapshotVersion: HELD.groupRevision })]);
        const page = await openConnectedRtcPage({
            sessionId: 'y',
            room: { snapshot: createRoom(HELD, HELD), planned, accepted: held, isLayoutReadable: true, roomReadAnswered: Promise.resolve() },
            openPeerIds: ['b', 'd', 'g'],
            replacedLayoutOverlapMs: REPLACED_LAYOUT_OVERLAP_MS,
            typeId: FRAME_TYPE_ID
        });

        await receiveBeforeLayout(page, frame!, 'g');
        expect(page.readAdmissionReasons(frame!)).toEqual([`not-yet-in-sync: ${RTC_ROOM_LAYOUT_PROMOTION_AWAITED_REASON}`]);
        page.server.state = {
            snapshot: createRoom(CURRENT, REPLACING),
            planned,
            accepted: planned,
            isLayoutReadable: true,
            roomReadAnswered: Promise.resolve()
        };
        await receiveRoom(page);
        await page.receiveLayout(planned);
        await settle();

        expect(page.delivered.map(readResourceId)).toEqual(['frame-130']);
        expect(page.readSent('d').map(readResourceId)).toEqual(['frame-130']);
        expect(page.readRoomReadCount()).toBe(0);
    });

    it('is handed over from a neighbour of the first of two layouts that both arrived before the snapshot naming the first', async () => {
        const [atFirst, afterSecond] = await createRelayedFrames('g', ['frame-130', 'frame-131'].map((id) => createFrame(id)));
        const page = await openPage({ revision: HELD, tree: CHAIN, openPeerIds: ['b', 'd'] });
        const first = createLayout(REPLACING, CHAIN_BY_G);
        const second = createLayout(LATER, CHAIN);
        const readAnswered = { isLayoutReadable: true, roomReadAnswered: Promise.resolve() };

        await page.receiveLayout(first);
        await settle();
        await page.openPeer('g');
        await page.receiveLayout(second);
        await settle();
        expect(readAcceptedLayoutRevision()).toEqual(HELD);
        page.server.state = { snapshot: createRoom(CURRENT, REPLACING), planned: second, accepted: first, ...readAnswered };
        await receiveRoom(page);
        await settle();
        page.startReceive(atFirst!, 'g');
        await settle();
        const deliveredAtFirst = page.delivered.map(readResourceId);
        page.server.state = {
            snapshot: createRoom({ groupRevision: 23, presenceRevision: 16 }, LATER),
            planned: second,
            accepted: second,
            ...readAnswered
        };
        await receiveRoom(page);
        await settle();
        page.startReceive(afterSecond!, 'g');
        await settle();

        expect(deliveredAtFirst, page.readAdmissionReasons(atFirst!).join(' / ')).toEqual(['frame-130']);
        expect(readAcceptedLayoutRevision()).toEqual(LATER);
        expect(page.delivered.map(readResourceId), page.readAdmissionReasons(afterSecond!).join(' / ')).toEqual(['frame-130', 'frame-131']);
        expect(page.readRoomReadCount()).toBe(0);
    });

    it('keeps the order of its ordered lane, with the frames that arrive after the layout behind those that waited', async () => {
        const frames = await createRelayedFrames('b', [1, 2, 3, 4].map((seq) => createOrderedFrame(seq)));
        const page = await openPageAwaitingTheChain();

        frames.slice(0, 3).forEach((frame) => page.startReceive(frame, 'b'));
        await settle();
        await receiveLayout(page, REPLACING);
        page.startReceive(frames[3]!, 'b');
        await settle();

        expect(page.delivered.map((message) => message.ordering?.seq)).toEqual([1, 2, 3, 4]);
        // Copies that arrive together leave in any order, held or not; the page behind keeps the lane's order itself.
        expect(page.readSent('d').filter(isFrame).map((message) => message.ordering?.seq).sort()).toEqual([1, 2, 3, 4]);
    });

    it('is not handed over once its neighbour\'s connection ended', async () => {
        const [frame] = await createRelayedFrames('b', [createFrame('frame-130')]);
        const page = await openPageAwaitingTheChain();

        await receiveBeforeLayout(page, frame!, 'b');
        page.removePeer('b');
        await receiveReplacingLayout(page);

        expect(readAcceptedLayoutRevision()).toEqual(REPLACING);
        expect(page.delivered).toEqual([]);
        expect(page.readSent('d')).toEqual([]);
    });

    it('is never handed over after a newer frame of its latest-wins track', async () => {
        const [older, newer] = await createRelayedFrames('b', [createTrackFrame(1), createTrackFrame(2)]);
        const page = await openPageAwaitingTheChain();

        await receiveBeforeLayout(page, older!, 'b');
        await vi.advanceTimersByTimeAsync(LAYOUT_DELAY_MS);
        await receiveLayout(page, REPLACING);
        page.startReceive(newer!, 'b');
        await settle();

        const heard = page.delivered.map((message) => message.ordering?.seq);
        expect(heard).toEqual([...heard].sort());
        expect(heard.at(-1)).toBe(2);
    });
});
