import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { acceptAuthoritativeGroupStateSnapshot } from '@shared-web/browser/state-cache/state-cache-snapshot-adoption.ts';
import { newALMulticastMessage, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALControlMessage } from '@shared/al-contracts/al-control.ts';

import { drainUntil } from '../../shared/advance-until.ts';
import { ORIGIN_ROOM, readCopies } from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { openConnectedRtcPage, type ConnectedRtcPage } from '../connection/connected-rtc-page-fixture.ts';
import {
    changeRoomPresence,
    createFrame,
    createLayout,
    createOrderedFrame,
    createOriginFrames,
    createReceiptedFrame,
    createRoom,
    CURRENT,
    EARLIER,
    FRAME_TYPE_ID,
    HELD,
    isFrame,
    LATER,
    LAYOUT_DELAY_MS,
    openPage,
    ORIGIN_AT_PAGE,
    readAcceptedLayoutRevision,
    receiveRoom,
    REPLACED_LAYOUT_OVERLAP_MS,
    replaceLayoutPastOverlap,
    REPLACING,
    settle,
    type LayoutTree
} from './rtc-frame-between-layouts-fixture.ts';

/** The page `y` is the neighbour of the author `a`, and `d` hangs below `b`. */
const D_ELSEWHERE: LayoutTree = { a: ['g', 'y'], b: ['d', 'g'], d: ['b'], g: ['a', 'b'], y: ['a'] };

/** The page joined a room that had accepted no layout yet, and had planned the first one. */
async function openPageWithoutLayout(openPeerIds: readonly string[]): Promise<ConnectedRtcPage> {
    const room = createRoom(HELD, HELD);
    return await openConnectedRtcPage({
        sessionId: 'y',
        room: {
            snapshot: { ...room, group: { ...room.group, acceptedLayoutIdentity: null } },
            planned: createLayout(HELD, ORIGIN_AT_PAGE),
            accepted: null,
            isLayoutReadable: true,
            roomReadAnswered: Promise.resolve()
        },
        openPeerIds,
        replacedLayoutOverlapMs: REPLACED_LAYOUT_OVERLAP_MS,
        typeId: FRAME_TYPE_ID
    });
}

/** The page holds a layout that hangs `d` elsewhere; the connection to `d`, its neighbour before, is still open. */
async function openPageWithDElsewhere(openPeerIds: readonly string[]): Promise<ConnectedRtcPage> {
    const page = await openPage({ revision: EARLIER, tree: ORIGIN_AT_PAGE, openPeerIds });
    await replaceLayoutPastOverlap(page, D_ELSEWHERE);
    return page;
}

/** The room names a layout the page has not received, in which `d` hangs below the page. */
async function nameLayout(page: ConnectedRtcPage): Promise<void> {
    const layout = createLayout(REPLACING, ORIGIN_AT_PAGE);
    page.server.state = {
        snapshot: createRoom(CURRENT, REPLACING),
        planned: layout,
        accepted: layout,
        isLayoutReadable: false,
        roomReadAnswered: Promise.resolve()
    };
    await receiveRoom(page);
}

async function receiveNamedLayout(page: ConnectedRtcPage): Promise<void> {
    await vi.advanceTimersByTimeAsync(LAYOUT_DELAY_MS);
    await page.receiveLayout(createLayout(REPLACING, ORIGIN_AT_PAGE));
    await settle();
    expect(readAcceptedLayoutRevision()).toEqual(REPLACING);
}

function createHopCountedFrame(algo: 'hop' | 'subtree'): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'chat', resourceId: algo, contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: FRAME_TYPE_ID,
        resource: {},
        options: { reliability: 'at-least-once', ttlMs: 30_000, minSnapshotVersion: CURRENT.groupRevision, qos: { ack: { algo } } }
    });
}

/** A position of the author's latest-wins track, which no page stores. */
function createPositionFrame(seq: number): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'position', resourceId: 'player', contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: FRAME_TYPE_ID,
        resource: { seq },
        options: {
            reliability: 'at-least-once',
            ack: 'none',
            ttlMs: 30_000,
            seq,
            orderingKey: 'player',
            minSnapshotVersion: CURRENT.groupRevision,
            qos: { durability: { algo: 'volatile' }, supersedence: { algo: 'latest-wins' } }
        }
    });
}

function readAckStatuses(page: ConnectedRtcPage): readonly string[] {
    return page.readSent('a').flatMap((message) => {
        const control = decodeALControlMessage(message).right;
        return control?.type === 'ack' ? [control.payload.status] : [];
    });
}

const toSeqs = (messages: readonly ALMessage[]): readonly (number | undefined)[] => messages.filter(isFrame).map((message) => message.ordering?.seq);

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

describe.each([
    { held: 'has no layout yet', openHolding: openPageWithoutLayout, heldRevision: undefined },
    { held: 'holds one that hangs the page behind elsewhere', openHolding: openPageWithDElsewhere, heldRevision: HELD }
])('a frame straight from its author at a page that lacks the layout its room names and $held', ({ openHolding, heldRevision }) => {
    async function openPageBetweenLayouts(openPeerIds: readonly string[] = ['a', 'd']): Promise<ConnectedRtcPage> {
        const page = await openHolding(openPeerIds);
        await nameLayout(page);
        expect(readAcceptedLayoutRevision()).toEqual(heldRevision);
        return page;
    }

    it('is handed to the app at once and passed on once when the layout arrives', async () => {
        const [frame] = await createOriginFrames([createFrame('frame-1')]);
        const page = await openPageBetweenLayouts();

        page.startReceive(frame!, 'a');
        await settle();
        const beforeLayout = { delivered: readCopies(page.delivered, frame!), passedOn: readCopies(page.readSent('d'), frame!) };
        await receiveNamedLayout(page);

        expect(beforeLayout).toEqual({ delivered: 1, passedOn: 0 });
        expect({ delivered: readCopies(page.delivered, frame!), passedOn: readCopies(page.readSent('d'), frame!) })
            .toEqual({ delivered: 1, passedOn: 1 });
    });

    it('passes on the frames of an ordered lane in their order, before those that arrive after the layout', async () => {
        const frames = await createOriginFrames([1, 2, 3, 4].map((seq) => createOrderedFrame(seq)));
        const page = await openPageBetweenLayouts();

        frames.slice(0, 3).forEach((frame) => page.startReceive(frame, 'a'));
        await settle();
        await receiveNamedLayout(page);
        page.startReceive(frames[3]!, 'a');
        await settle();

        expect(toSeqs(page.delivered)).toEqual([1, 2, 3, 4]);
        expect(toSeqs(page.readSent('d'))).toEqual([1, 2, 3, 4]);
    });

    it('never passes on an older frame of a latest-wins track after a newer one', async () => {
        const frames = await createOriginFrames([1, 2, 3].map(createPositionFrame));
        const page = await openPageBetweenLayouts();

        frames.forEach((frame) => page.startReceive(frame, 'a'));
        await settle();
        await receiveNamedLayout(page);

        const passedOn = toSeqs(page.readSent('d'));
        expect(passedOn).toEqual([3]);
    });

    it('is passed on without its author sending it again when each recipient confirms it', async () => {
        const [frame] = await createOriginFrames([createReceiptedFrame()]);
        const page = await openPageBetweenLayouts();

        page.startReceive(frame!, 'a');
        await settle();
        expect(readCopies(page.delivered, frame!)).toBe(1);
        await receiveNamedLayout(page);

        expect(readCopies(page.readSent('d'), frame!)).toBe(1);
    });

    it.each(['hop', 'subtree'] as const)('is passed on once when it asks for a %s receipt', async (algo) => {
        const [frame] = await createOriginFrames([createHopCountedFrame(algo)]);
        const page = await openPageBetweenLayouts();

        page.startReceive(frame!, 'a');
        await settle();
        await receiveNamedLayout(page);

        expect({ delivered: readCopies(page.delivered, frame!), passedOn: readCopies(page.readSent('d'), frame!) })
            .toEqual({ delivered: 1, passedOn: 1 });
    });

    it('is passed on once under a hop receipt when the layout arrives while it is being admitted', async () => {
        const [frame] = await createOriginFrames([createHopCountedFrame('hop')]);
        const page = await openPageBetweenLayouts();

        page.startReceive(frame!, 'a');
        await receiveNamedLayout(page);

        expect({ delivered: readCopies(page.delivered, frame!), passedOn: readCopies(page.readSent('d'), frame!) })
            .toEqual({ delivered: 1, passedOn: 1 });
    });

    it('is passed on when the room changed again before the layout arrived', async () => {
        const [frame] = await createOriginFrames([createFrame('frame-1')]);
        const page = await openPageBetweenLayouts();

        page.startReceive(frame!, 'a');
        await settle();
        changeRoomPresence();
        await settle();
        await receiveNamedLayout(page);

        expect({ delivered: readCopies(page.delivered, frame!), passedOn: readCopies(page.readSent('d'), frame!) })
            .toEqual({ delivered: 1, passedOn: 1 });
    });

    it('is passed on when a newer layout arrives before the room that names it', async () => {
        const [frame] = await createOriginFrames([createFrame('frame-1')]);
        const page = await openPageBetweenLayouts();

        page.startReceive(frame!, 'a');
        await settle();
        const newer = createLayout(LATER, ORIGIN_AT_PAGE);
        await page.receiveLayout(newer);
        await settle();
        page.server.state = { ...page.server.state, snapshot: createRoom({ groupRevision: 23, presenceRevision: 16 }, LATER), planned: newer, accepted: newer };
        await receiveRoom(page);
        await settle();

        expect(readAcceptedLayoutRevision()).toEqual(LATER);
        expect({ delivered: readCopies(page.delivered, frame!), passedOn: readCopies(page.readSent('d'), frame!) })
            .toEqual({ delivered: 1, passedOn: 1 });
    });

    it.each([
        ['without a receipt', () => createFrame('frame-1')],
        ['with a receipt of each recipient', createReceiptedFrame]
    ])('reaches a neighbour whose connection opens after the layout arrived, %s', async (_receipt, create) => {
        const [frame] = await createOriginFrames([create()]);
        const page = await openPageBetweenLayouts(['a']);

        page.startReceive(frame!, 'a');
        await settle();
        await receiveNamedLayout(page);
        await page.openPeer('d');
        await settle();

        expect({ delivered: readCopies(page.delivered, frame!), passedOn: readCopies(page.readSent('d'), frame!) })
            .toEqual({ delivered: 1, passedOn: 1 });
    });

    it('is passed on when the connection to its author ends before the layout arrives', async () => {
        const [frame] = await createOriginFrames([createFrame('frame-1')]);
        const page = await openPageBetweenLayouts();

        page.startReceive(frame!, 'a');
        await settle();
        page.removePeer('a');
        await receiveNamedLayout(page);

        expect(readCopies(page.readSent('d'), frame!)).toBe(1);
    });

    it('is passed on once when the room names yet another layout before its turn came', async () => {
        const frames = await createOriginFrames(Array.from({ length: 12 }, (_, index) => createFrame(`frame-${index}`)));
        const page = await openPageBetweenLayouts();
        frames.forEach((frame) => page.startReceive(frame, 'a'));
        await settle();

        await page.receiveLayout(createLayout(REPLACING, ORIGIN_AT_PAGE));
        // A frame let in again is passed on by later work; without a layout by then it is not, a limit D1354 states.
        await drainUntil(() => {
            const judgedAgain = frames.filter((frame) => page.readAdmissionReasons(frame).length > 1);
            return judgedAgain.length > 1 && judgedAgain.every((frame) => readCopies(page.readSent('d'), frame) === 1);
        });
        expect(frames.some((frame) => page.readAdmissionReasons(frame).length === 1), 'A frame still waits for its turn.').toBe(true);
        const next = createLayout(LATER, ORIGIN_AT_PAGE);
        page.server.state = { ...page.server.state, snapshot: createRoom({ groupRevision: 23, presenceRevision: 16 }, LATER), planned: next, accepted: next };
        // Within this task, so before another frame's turn: a room sent over the WebSocket is taken in over several.
        await acceptAuthoritativeGroupStateSnapshot(page.server.state.snapshot, ORIGIN_ROOM);
        expect(readAcceptedLayoutRevision()).toEqual(REPLACING);
        await settle();
        await page.receiveLayout(next);
        await settle();

        expect(new Set(page.readSent('d').filter(isFrame).map((message) => message.id.msgId))).toEqual(new Set(frames.map((frame) => frame.id.msgId)));
        expect(page.delivered).toHaveLength(frames.length);
    });

    it.each(['none', 'hop', 'subtree'] as const)('is shown at once when it is meant for this page alone, with the receipt %s', async (algo) => {
        const page = await openPageBetweenLayouts();
        const message = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            toPeerId: 'y',
            route: { topicId: 'chat', resourceId: 'whisper', contextId: 'room' },
            typeId: FRAME_TYPE_ID,
            resource: {},
            options: { groupRef: ORIGIN_ROOM, reliability: 'at-least-once', ttlMs: 30_000, qos: { ack: { algo } } }
        });

        page.startReceive(message, 'a');
        await settle();

        expect(readCopies(page.delivered, message)).toBe(1);
    });

    it('is passed on while IndexedDB cannot be read, as a message kept in memory alone', async () => {
        const [frame] = await createOriginFrames([createFrame('frame-1')]);
        const page = await openPageBetweenLayouts();
        page.startReceive(frame!, 'a');
        await settle();
        vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(() => {
            throw new DOMException('The database is closed.', 'InvalidStateError');
        });

        await receiveNamedLayout(page);

        expect(readCopies(page.readSent('d'), frame!)).toBe(1);
    });

    it('is not passed on once it expired', async () => {
        const page = await openPageBetweenLayouts();
        const [frame] = await createOriginFrames([createFrame('frame-1', { ttlMs: LAYOUT_DELAY_MS })]);

        page.startReceive(frame!, 'a');
        await settle();
        await receiveNamedLayout(page);

        expect({ delivered: readCopies(page.delivered, frame!), passedOn: readCopies(page.readSent('d'), frame!) })
            .toEqual({ delivered: 1, passedOn: 0 });
    });
});

describe('a frame straight from its author at a page that has no layout yet', () => {
    it.each(['hop', 'subtree'] as const)('is acknowledged for its %s only once the page has passed it on', async (algo) => {
        const [frame] = await createOriginFrames([createHopCountedFrame(algo)]);
        const page = await openPageWithoutLayout(['a', 'd']);
        await nameLayout(page);

        page.startReceive(frame!, 'a');
        await settle();
        const acknowledgedBeforeLayout = readAckStatuses(page);
        await receiveNamedLayout(page);

        expect(acknowledgedBeforeLayout).toEqual([]);
        if (algo === 'hop') {
            expect(readAckStatuses(page)).not.toEqual([]);
        }
        expect({ delivered: readCopies(page.delivered, frame!), passedOn: readCopies(page.readSent('d'), frame!) })
            .toEqual({ delivered: 1, passedOn: 1 });
    });
});

describe('a frame straight from its author at a page that is leaving', () => {
    it('is passed on once over the layout the page holds', async () => {
        const [frame] = await createOriginFrames([createFrame('frame-1')]);
        const page = await openPage({ revision: HELD, tree: ORIGIN_AT_PAGE, openPeerIds: ['a', 'd'] });
        const room = createRoom(CURRENT, REPLACING);
        const activeSessions = room.activeSessions.map((session) => session.sessionId === 'y' ? { ...session, drainingAtEpochMs: Date.now() } : session);
        page.server.state = { ...page.server.state, snapshot: { ...room, activeSessions }, isLayoutReadable: false };
        await receiveRoom(page);
        expect(readAcceptedLayoutRevision()).toEqual(HELD);

        page.startReceive(frame!, 'a');
        await settle();
        expect(readCopies(page.readSent('d'), frame!)).toBe(1);
        await receiveNamedLayout(page);

        expect(readCopies(page.readSent('d'), frame!)).toBe(1);
    });
});
