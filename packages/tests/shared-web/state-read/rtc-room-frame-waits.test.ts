import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { adoptGroupSnapshotsFromHeartbeat } from '@shared-web/browser/state-cache/group-heartbeat-snapshot-adoption.ts';
import { RtcGroupSnapshotRefresh } from '@shared-web/browser/state-read/rtc-group-snapshot-refresh.ts';
import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { OverlayInfo } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { defaultRepositoryManager } from '@shared/cache/defaultRepositoryManager.ts';
import {
    configureGroupStateSnapshotRepository,
    findGroupStateSnapshotByRef,
    onGroupStateSnapshotChange,
    refreshGroupStateSnapshotIfUnchanged,
    removeGroupStateSnapshotByRef,
    setGroupStateSnapshot
} from '@shared/repository/group-state-snapshots-repository.ts';
import { removeAcceptedOverlayByGroupRef } from '@shared/repository/overlays-repository.ts';
import { toOverlayLayoutIdentity } from '@shared/repository/to-overlay-layout-identity.ts';
import { waitForNextTask } from '@shared/resilience/timing/wait-for-next-task.ts';

import { configureTestCacheRepositories } from '../../configure-test-cache-repositories.ts';
import {
    createOriginOverlay,
    createOriginSnapshot,
    ORIGIN_ROOM,
    toOriginSnapshotAfterLeave,
    writeAcceptedServerOverlay
} from '../../shared/multicast/rtc-origin-overlay-fixture.ts';

const OTHER_ROOM: GroupRef = { ...ORIGIN_ROOM, groupId: 'other-room' };
const SELF_PRINCIPAL_ID = 'y';
const START_EPOCH_MS = 1_000_000;
const TTL_MS = 30_000;
const ROOM_CACHE_MS = 60_000;
/** What one neighbour may have waiting, and what one room may, as the README states them. */
const PEER_FRAMES = 64;
const ROOM_FRAMES = 128;
const PEER_KIB = 1024;
const ROOM_KIB = 2048;
/** How long a room is not read again after a read of it failed. */
const FAILED_READ_PAUSE_MS = 250;
/** What all the frames that wait at a page may hold. */
const PAGE_FRAMES = 256;

const LAYOUT_AWAITED: ALInboundMessageRuntime.Acceptance = {
    kind: 'not-admitted',
    reason: 'not-yet-in-sync: Awaiting server room relay authority',
    dropReasonCode: 'not-yet-in-sync'
};

type Answer = 'admit-again' | 'given-up' | 'waiting';

interface WaitsFixture {
    readonly refresh: RtcGroupSnapshotRefresh;
    /** The floor of each read of a room begun so far; every read fails. */
    readonly roomReads: readonly number[];
    /** Hands over each frame `fromPeerId` sent and the page refused for want of a layout, one after another. */
    wait(fromPeerId: string, frames: readonly ALMessage[]): readonly { readonly answer: Answer; }[];
    /** The clock moves on by `elapsedMs`, and the timers due by then run. */
    advance(elapsedMs: number): Promise<void>;
    readonly scheduledCount: () => number;
}

describe('the frames refused for want of their room\'s layout', () => {
    beforeEach(() => configureTestCacheRepositories());

    it('are admitted again at the next accepted layout of their room, oldest first, and at no other room\'s', async () => {
        const fixture = createWaits();
        const order: string[] = [];
        for (const resourceId of ['1', '2', '3']) {
            void judge(fixture.refresh, createFrame(resourceId), 'b').then(() => order.push(resourceId));
        }

        await acceptLayout(OTHER_ROOM, 1);
        expect(order).toEqual([]);
        await acceptLayout(ORIGIN_ROOM, 1);

        expect(order).toEqual(['1', '2', '3']);
        await fixture.advance(FAILED_READ_PAUSE_MS);
        expect(fixture.scheduledCount()).toBe(0);
    });

    it('are judged a few in a task, so that the page draws and takes input meanwhile', async () => {
        const fixture = createWaits();
        const frames = fixture.wait('b', createFrames(PEER_FRAMES));

        void acceptLayout(ORIGIN_ROOM, 1);
        const judgedByTask = [0];
        while (countAnswers(frames).waiting > 0 && judgedByTask.length < 1_000) {
            await waitForNextTask();
            judgedByTask.push(PEER_FRAMES - countAnswers(frames).waiting);
        }

        const judgedInTasks = judgedByTask.slice(1).map((judged, task) => judged - judgedByTask[task]!);
        expect(countAnswers(frames)).toEqual({ waiting: 0, givenUp: 0 });
        expect(Math.max(...judgedInTasks)).toBeLessThan(PEER_FRAMES / 2);
    });

    it('are judged before each frame of their room that arrives meanwhile, and another room\'s frame waits for none', async () => {
        const { refresh } = createWaits();
        const order: string[] = [];
        const first = judge(refresh, createFrame('first'), 'b').then(() => order.push('first'));
        const waited = createFrames(20);
        waited.forEach((frame) => void judge(refresh, frame, 'b').then(() => order.push(readResourceId(frame))));
        expect(refresh.beforeInboundAdmission(createFrame('early'), 'b')).toBeUndefined();

        const accepted = acceptLayout(ORIGIN_ROOM, 1);
        await first;
        // Another neighbour can carry the same stream.
        void refresh.beforeInboundAdmission(createFrame('arriving'), 'c')?.then((isItsTurn) => order.push(`arriving: ${isItsTurn}`));
        expect(refresh.beforeInboundAdmission(createFrame('other', { roomRef: OTHER_ROOM }), 'b')).toBeUndefined();
        await accepted;

        expect(order).toEqual(['first', ...waited.map(readResourceId), 'arriving: true']);
        expect(refresh.beforeInboundAdmission(createFrame('late'), 'b')).toBeUndefined();
    });

    it('are judged before every frame that arrives meanwhile, also past the bounds', async () => {
        const { refresh } = createWaits();
        const order: string[] = [];
        const first = judge(refresh, createFrame('first'), 'b');
        const waited = createFrames(20);
        waited.forEach((frame) => void judge(refresh, frame, 'b').then(() => order.push(readResourceId(frame))));

        void acceptLayout(ORIGIN_ROOM, 1);
        await first;
        const arriving = createFrames(PEER_FRAMES + 1);
        await Promise.all(arriving.map(async (frame, index) => {
            expect(await refresh.beforeInboundAdmission(frame, 'b')).toBe(true);
            order.push(`arrived ${index}`);
        }));

        expect(order).toEqual([...waited.map(readResourceId), ...arriving.map((_, index) => `arrived ${index}`)]);
    });

    it('leave no queue behind although a frame arrives in every task', async () => {
        const { refresh } = createWaits();
        const held = createFrames(20).map(async (frame) => await judge(refresh, frame, 'b'));
        void acceptLayout(ORIGIN_ROOM, 1);
        await held[0];

        let arrivedInTurn = 0;
        while (arrivedInTurn < 200 && refresh.beforeInboundAdmission(createFrame(`arrived ${arrivedInTurn}`), 'b')) {
            arrivedInTurn += 1;
            await waitForNextTask();
        }

        expect(arrivedInTurn).toBeLessThan(40);
        expect(await Promise.all(held)).toEqual(held.map(() => true));
    });

    it('take no second place for a further copy from the same neighbour, and one for another neighbour\'s copy', async () => {
        const fixture = createWaits();
        const first = judge(fixture.refresh, createFrame('first'), 'b');
        const frame = createFrame('repeated');
        const waited = fixture.wait('b', [...createFrames(20), frame]);
        const copies = ['b', 'c'].flatMap((peerId) => fixture.wait(peerId, [structuredClone(frame)]));
        const [ofAnotherSender] = fixture.wait('b', [{ ...frame, id: { ...frame.id, senderId: 'c' } }]);
        await settle();
        expect([...copies, ofAnotherSender!].map(({ answer }) => answer)).toEqual(['given-up', 'waiting', 'waiting']);

        void acceptLayout(ORIGIN_ROOM, 1);
        await first;
        const turns = ['b', 'd'].map(async (peerId) => await fixture.refresh.beforeInboundAdmission(structuredClone(frame), peerId));

        expect(await Promise.all(turns)).toEqual([false, true]);
        expect(countAnswers(waited)).toEqual({ waiting: 0, givenUp: 0 });
    });

    it('take a further copy from the same neighbour once the first one\'s wait expired', async () => {
        const fixture = createWaits();
        const frame = createFrame('repeated');
        const [first] = fixture.wait('b', [frame]);
        await fixture.advance(TTL_MS);
        const [further] = fixture.wait('b', [{ ...createFrame('repeated'), id: frame.id }]);
        await settle();

        expect([first!.answer, further!.answer]).toEqual(['given-up', 'waiting']);
    });

    it('keep the place of the first copy when it is refused again after a further one arrived', async () => {
        const { refresh } = createWaits();
        const frame = createFrame('1');
        const order: string[] = [];
        const first = judge(refresh, frame, 'b');
        const others = createFrames(20).map(async (other) => await judge(refresh, other, 'b').then(() => order.push('other')));
        void acceptLayout(ORIGIN_ROOM, 1);
        await first;
        const further = refresh.beforeInboundAdmission(structuredClone(frame), 'b');
        removeAcceptedOverlayByGroupRef(ORIGIN_ROOM);
        const again = judge(refresh, frame, 'b').then((isAdmittedAgain) => order.push(`first: ${isAdmittedAgain}`));
        void further?.then(() => order.push('further'));

        await acceptLayout(ORIGIN_ROOM, 2);
        await Promise.all([...others, again, further]);

        expect(order.indexOf('first: true')).toBeGreaterThanOrEqual(0);
        expect(order.indexOf('first: true')).toBeLessThan(order.lastIndexOf('other'));
        expect(order.at(-1)).toBe('further');
    });

    it('leave each frame that arrives meanwhile its own deadline, at which it is judged out of turn', async () => {
        const fixture = createWaits();
        const first = judge(fixture.refresh, createFrame('0'), 'c');
        fixture.wait('b', createFrames(60));
        void acceptLayout(ORIGIN_ROOM, 1);
        await first;
        createFrames(300).forEach((frame) => void fixture.refresh.beforeInboundAdmission(frame, 'b'));
        const judged: string[] = [];
        for (const lifetimeMs of [3_000, 1_000]) {
            const frame = createFrame(`${lifetimeMs}`);
            const arriving = { ...frame, constraints: { ...frame.constraints, expiresAtMs: START_EPOCH_MS + lifetimeMs } };
            void fixture.refresh.beforeInboundAdmission(arriving, 'b')?.then((isJudged) => judged.push(`${lifetimeMs}: ${isJudged}`));
        }

        await fixture.advance(1_000);

        expect(judged).toEqual(['1000: true']);
    });

    it('are each judged in their turn although their neighbour goes, and given up when the page ends', async () => {
        const { refresh } = createWaits();
        const first = judge(refresh, createFrame('1'), 'b');
        const waited = createFrames(20).map(async (frame) => await judge(refresh, frame, 'b'));

        void acceptLayout(ORIGIN_ROOM, 1);
        await first;
        const arrived = refresh.beforeInboundAdmission(createFrame('arriving'), 'b');
        refresh.removePeer('b');
        expect(await waited[10]).toBe(true);
        refresh.dispose();

        expect([await waited.at(-1), await arrived]).toEqual([false, false]);
    });

    it('keep their order when the layout comes while a change without one has them judged', async () => {
        const { refresh } = createWaits();
        const order: string[] = [];
        const isLayoutHeld = (): boolean => refresh.readRoomAuthority(createFrame('any')).acceptedLayout !== undefined;
        const firstRefusedAgain = Promise.withResolvers<void>();
        for (const resourceId of ['1', '2', '3']) {
            const frame = createFrame(resourceId);
            void (async () => {
                for (await judge(refresh, frame, 'b'); !isLayoutHeld(); await judge(refresh, frame, 'b')) {
                    firstRefusedAgain.resolve();
                }
                order.push(resourceId);
            })();
        }

        void acceptRoom(1);
        await firstRefusedAgain.promise;
        await acceptLayout(ORIGIN_ROOM, 1);

        expect(order).toEqual(['1', '2', '3']);
    });

    it('keep waiting while the room\'s layout is removed', async () => {
        await acceptLayout(ORIGIN_ROOM, 1);
        const fixture = createWaits();
        const [frame] = fixture.wait('d', [createFrame('1')]);

        removeAcceptedOverlayByGroupRef(ORIGIN_ROOM);
        await settle();

        expect(frame!.answer).toBe('waiting');
    });

    it('are given up at their own expiry', async () => {
        const fixture = createWaits();
        const [frame] = fixture.wait('b', [createFrame('1')]);

        await fixture.advance(TTL_MS - 1);
        expect(frame!.answer).toBe('waiting');
        await fixture.advance(1);

        expect(frame!.answer).toBe('given-up');
    });

    it('do not wait at all without an expiry', async () => {
        const fixture = createWaits();
        const [frame] = fixture.wait('b', [{ ...createFrame('1'), constraints: undefined }]);
        await settle();

        expect(frame!.answer).toBe('given-up');
        expect(fixture.scheduledCount()).toBe(0);
    });

    it('keep to one neighbour\'s count: a frame past it is given up and those before it stay', async () => {
        const fixture = createWaits();
        const frames = fixture.wait('b', createFrames(PEER_FRAMES + 1));
        const [neighbour] = fixture.wait('c', [createFrame('of-c')]);
        await settle();

        expect(countAnswers(frames)).toEqual({ waiting: PEER_FRAMES, givenUp: 1 });
        expect(frames.at(-1)!.answer).toBe('given-up');
        expect(neighbour!.answer).toBe('waiting');
    });

    it('that the app has already give way, the oldest first, to a newer one and to one the app lacks', async () => {
        const { refresh } = createWaits();
        await acceptRoom(1, 1);
        const shown = createFrames(PEER_FRAMES + 1).map(async (frame) => await judgeShown(refresh, frame));
        const lacking = judge(refresh, createFrame('lacking'), 'b');
        await settle();

        expect(await Promise.all(shown.slice(0, 3).map(readAnswer))).toEqual(['given-up', 'given-up', 'waiting']);
        expect(await Promise.all([shown.at(-1)!, lacking].map(readAnswer))).toEqual(['waiting', 'waiting']);
    });

    it('that the app lacks never give way to one it has', async () => {
        const fixture = createWaits();
        await acceptRoom(1, 1);
        const lacking = fixture.wait('b', createFrames(PEER_FRAMES));

        const shown = judgeShown(fixture.refresh, createFrame('shown'));

        expect(await readAnswer(shown)).toBe('given-up');
        expect(countAnswers(lacking)).toEqual({ waiting: PEER_FRAMES, givenUp: 0 });
    });

    it('that the app has stay when one that arrives does not fit even without them', async () => {
        const fixture = createWaits();
        await acceptRoom(1, 1);
        fixture.wait('b', createFrames(PEER_KIB / 32 - 2, 32));
        const shown = createFrames(4).map((frame) => readAnswer(judgeShown(fixture.refresh, frame)));

        const [large] = fixture.wait('b', createFrames(1, 120));
        await settle();

        expect(large!.answer).toBe('given-up');
        expect(await Promise.all(shown)).toEqual(shown.map(() => 'waiting'));
    });

    it('keep to one neighbour\'s bytes', async () => {
        const fixture = createWaits();
        const frames = fixture.wait('b', createFrames(PEER_KIB / 32, 32));
        const [neighbour] = fixture.wait('c', createFrames(1, 32));
        await settle();

        // The envelope around each payload takes its own bytes, so one payload fewer fits.
        expect(countAnswers(frames)).toEqual({ waiting: PEER_KIB / 32 - 1, givenUp: 1 });
        expect(neighbour!.answer).toBe('waiting');
    });

    it('share a full room\'s places fairly between its neighbours', async () => {
        const fixture = createWaits();
        const first = fixture.wait('b', createFrames(PEER_FRAMES));
        const second = fixture.wait('c', createFrames(ROOM_FRAMES - PEER_FRAMES));
        const others = fixture.wait('d', createFrames(PEER_FRAMES));
        const [other] = fixture.wait('e', [createFrame('other', { roomRef: OTHER_ROOM })]);
        await settle();

        expect([first, second, others].map((frames) => countAnswers(frames).waiting)).toEqual([43, 43, 42]);
        expect(first.slice(0, 43).every(({ answer }) => answer === 'waiting')).toBe(true);
        expect(other!.answer).toBe('waiting');
    });

    it('that the app has keep their neighbour\'s fair share of a full room', async () => {
        const fixture = createWaits();
        await acceptRoom(1, 1);
        const shown = createFrames(4).map((frame) => readAnswer(judgeShown(fixture.refresh, frame)));

        const others = ['c', 'd'].map((peerId) => fixture.wait(peerId, createFrames(PEER_FRAMES)));
        await settle();

        expect(await Promise.all(shown)).toEqual(shown.map(() => 'waiting'));
        expect(others.map((frames) => countAnswers(frames).waiting)).toEqual([62, 62]);
    });

    it('make room in a full room with the oldest the app has, whichever neighbour\'s arrives', async () => {
        const fixture = createWaits();
        await acceptRoom(1, 1);
        const lacking = fixture.wait('b', createFrames(PEER_FRAMES - 2));
        const shown = createFrames(2).map((frame) => readAnswer(judgeShown(fixture.refresh, frame)));
        fixture.wait('c', createFrames(PEER_FRAMES));

        const [arriving] = fixture.wait('d', createFrames(1));
        await settle();

        expect(await Promise.all(shown)).toEqual(['given-up', 'waiting']);
        expect(countAnswers(lacking).givenUp).toBe(0);
        expect(arriving!.answer).toBe('waiting');
    });

    it('make room in a full room with the one that came last, also after an earlier one was refused again', async () => {
        const fixture = createWaits();
        const [first, ...later] = createFrames(PEER_FRAMES);
        fixture.wait('b', [first!, ...later]);
        await acceptRoom(1);
        await fixture.advance(0);
        const laterAgain = fixture.wait('b', later);
        const [firstAgain] = fixture.wait('b', [first!]);
        fixture.wait('c', createFrames(PEER_FRAMES));

        fixture.wait('d', createFrames(1));
        await settle();

        expect([firstAgain!.answer, laterAgain.at(-1)!.answer]).toEqual(['waiting', 'given-up']);
    });

    it('make room for bytes with those of the neighbour that holds the most bytes', async () => {
        const fixture = createWaits();
        const small = fixture.wait('b', createFrames(PEER_FRAMES));
        const large = ['c', 'd'].map((peerId) => fixture.wait(peerId, createFrames(30, 32)));

        const [arriving] = fixture.wait('e', createFrames(1, 120));
        await settle();

        expect(countAnswers(small).givenUp).toBe(0);
        expect(large.map((frames) => countAnswers(frames).givenUp)).toEqual([2, 1]);
        expect(arriving!.answer).toBe('waiting');
    });

    it('cause the next read of their room 250 ms after one that failed', async () => {
        const fixture = createWaits();
        fixture.wait('b', createFrames(1));
        await settle();
        fixture.wait('b', createFrames(1));

        await fixture.advance(FAILED_READ_PAUSE_MS - 1);
        expect(fixture.roomReads).toHaveLength(1);
        await fixture.advance(1);

        expect(fixture.roomReads).toHaveLength(2);
    });

    it('keep to one room\'s bytes', async () => {
        const fixture = createWaits();
        const kept = ['b', 'c'].flatMap((peerId) => fixture.wait(peerId, createFrames(ROOM_KIB / 64 - 1, 32)));
        const [filling] = fixture.wait('d', createFrames(1, 8));
        expect(countAnswers(kept).givenUp).toBe(0);
        const [past] = fixture.wait('d', createFrames(1, 32));
        await settle();

        expect(countAnswers(kept).givenUp).toBe(1);
        expect([filling!.answer, past!.answer]).toEqual(['waiting', 'waiting']);
    });

    it('make room for later frames once they are admitted again', async () => {
        const fixture = createWaits();
        const frames = fixture.wait('b', createFrames(PEER_FRAMES));
        await acceptLayout(ORIGIN_ROOM, 1);
        await expect.poll(() => countAnswers(frames).waiting).toBe(0);

        removeAcceptedOverlayByGroupRef(ORIGIN_ROOM);
        const [next] = fixture.wait('b', [createFrame('next')]);
        await settle();

        expect(next!.answer).toBe('waiting');
    });

    it('keep to one page\'s count over all its rooms', async () => {
        const fixture = createWaits();
        const kept = ['b', 'c', 'd', 'e'].flatMap((peerId) =>
            fixture.wait(peerId, createFrames(PAGE_FRAMES / 4, 0, { ...ORIGIN_ROOM, groupId: `room-of-${peerId}` }))
        );
        const [past] = fixture.wait('f', [createFrame('past')]);
        await settle();

        expect(countAnswers(kept)).toEqual({ waiting: PAGE_FRAMES - 1, givenUp: 1 });
        expect(past!.answer).toBe('waiting');
    });

    it.each(
        [
            { change: 'a layout', changeRoom: async () => await acceptLayout(ORIGIN_ROOM, 1) },
            { change: 'a snapshot', changeRoom: async () => await acceptRoom(1) }
        ]
    )('are admitted again at once when $change came while they were being refused, and wait at the next refusal', async ({ changeRoom }) => {
        const { refresh } = createWaits();
        const frame = createFrame('1');
        const authorityBefore = refresh.readRoomAuthority(frame);
        await changeRoom();

        // `g` is no neighbour in the layout: a replaced layout's neighbour is admitted for its overlap all the same.
        expect(await readAnswer(judge(refresh, frame, 'g', authorityBefore))).toBe('admit-again');
        expect(await readAnswer(judge(refresh, frame, 'g'))).toBe('waiting');
    });

    it('are admitted again when their admission was rejected while the room changed, and only then', async () => {
        const { refresh } = createWaits();
        const rejected = { message: createFrame('1'), acceptance: undefined, fromPeerId: 'b', authorityBefore: refresh.readRoomAuthority(createFrame('1')) };

        expect(await refresh.afterInboundAdmission(rejected)).toBe(false);
        await acceptLayout(ORIGIN_ROOM, 1);

        expect(await refresh.afterInboundAdmission(rejected)).toBe(true);
    });

    it('are admitted again when the room changed while they were being admitted, before its observers heard of it', async () => {
        const { refresh } = createWaits();
        const observed = Promise.withResolvers<void>();
        onTestFinished(onGroupStateSnapshotChange(async () => await observed.promise));
        await acceptRoom(1);
        const message = createFrame('1');
        const authorityBefore = refresh.readRoomAuthority(message);
        await acceptRoom(2);

        const answer = refresh.afterInboundAdmission({ message, acceptance: undefined, fromPeerId: 'b', authorityBefore });
        observed.resolve();

        expect(await answer).toBe(true);
    });

    it('are not admitted again because another room changed while they were being refused', async () => {
        const { refresh } = createWaits();
        const frame = createFrame('1');
        const authorityBefore = refresh.readRoomAuthority(frame);
        await acceptLayout(OTHER_ROOM, 1);

        expect(await readAnswer(judge(refresh, frame, 'b', authorityBefore))).toBe('waiting');
    });

    it('are admitted again at each change of the room\'s snapshot, and at no renewal of the one held', async () => {
        const fixture = createWaits();
        const frame = createFrame('1');
        const first = judge(fixture.refresh, frame, 'b');
        const snapshot = await acceptRoom(1);
        expect(await readAnswer(first)).toBe('admit-again');

        const second = judge(fixture.refresh, frame, 'b');
        refreshGroupStateSnapshotIfUnchanged(snapshot, snapshot);
        expect(await readAnswer(second)).toBe('waiting');
        await acceptRoom(2);

        expect(await readAnswer(second)).toBe('admit-again');
        expect(fixture.roomReads).toHaveLength(1);
    });

    it('are admitted again when a renewal of the leases makes a room readable that had lapsed from the cache', async () => {
        vi.useFakeTimers({ toFake: ['Date'], now: START_EPOCH_MS });
        onTestFinished(() => void vi.useRealTimers());
        configureGroupStateSnapshotRepository({ ttlMs: ROOM_CACHE_MS });
        const fixture = createWaits();
        const room = await acceptRoom(1);
        const [frame] = fixture.wait('b', [createFrame('1')]);

        vi.setSystemTime(START_EPOCH_MS + ROOM_CACHE_MS + 1);
        expect(findGroupStateSnapshotByRef(ORIGIN_ROOM)).toBeUndefined();
        adoptGroupSnapshotsFromHeartbeat([], [toRenewedRoom(room)]);
        await settle();

        expect(frame!.answer).toBe('admit-again');
    });

    it('are admitted again by a snapshot that names a layout only while the page holds that very layout', async () => {
        const fixture = createWaits();
        await acceptLayout(ORIGIN_ROOM, 1);
        const [frame] = fixture.wait('g', [createFrame('1')]);

        await acceptRoom(1, 2);
        expect(frame!.answer).toBe('waiting');
        await acceptRoom(2, 1);

        expect(frame!.answer).toBe('admit-again');
    });

    it.each(
        [
            { event: 'this session\'s principal left their room', lose: (room: GroupSnapshot) => setGroupStateSnapshot(toOriginSnapshotAfterLeave(room, 'y')) },
            { event: 'their room is removed from this session', lose: () => removeGroupStateSnapshotByRef(ORIGIN_ROOM) }
        ]
    )('stay when $event, admitted again when it returns or given up at their expiry', async ({ lose }) => {
        const fixture = createWaits();
        const room = await acceptRoom(1);
        const [rejoined] = fixture.wait('b', [createFrame('1')]);

        lose(room);
        await settle();
        expect(rejoined!.answer).toBe('waiting');
        const rejoinedRoom = await acceptRoom(3);
        expect(rejoined!.answer).toBe('admit-again');

        const [expired] = fixture.wait('b', [createFrame('2')]);
        lose(rejoinedRoom);
        await fixture.advance(TTL_MS);

        expect(expired!.answer).toBe('given-up');
    });

    it('are given up with their neighbour, and another neighbour\'s stay', async () => {
        const fixture = createWaits();
        const [removed] = fixture.wait('b', [createFrame('1')]);
        const [kept] = fixture.wait('c', [createFrame('2')]);

        fixture.refresh.removePeer('b');
        await settle();
        await fixture.advance(FAILED_READ_PAUSE_MS);
        await fixture.advance(FAILED_READ_PAUSE_MS);

        expect([removed!.answer, kept!.answer]).toEqual(['given-up', 'waiting']);
        expect(fixture.scheduledCount()).toBe(1);
    });

    it('are given up on dispose between a read that failed and the next, which does not come', async () => {
        const fixture = createWaits();
        const [frame] = fixture.wait('b', [createFrame('1')]);
        await settle();
        const [later] = fixture.wait('b', [createFrame('2')]);

        fixture.refresh.dispose();
        await fixture.advance(FAILED_READ_PAUSE_MS);

        expect([frame!.answer, later!.answer]).toEqual(['given-up', 'given-up']);
        expect(fixture.scheduledCount()).toBe(0);
        expect(fixture.roomReads).toHaveLength(1);
    });

    it('are given up on dispose, and stay given up at a later layout', async () => {
        const fixture = createWaits();
        const [frame] = fixture.wait('b', [createFrame('1')]);

        fixture.refresh.dispose();
        await acceptLayout(ORIGIN_ROOM, 1);

        expect(frame!.answer).toBe('given-up');
        expect(fixture.scheduledCount()).toBe(0);
    });
});

function createWaits(): WaitsFixture {
    let nowMs = START_EPOCH_MS;
    const scheduled = new Set<{ readonly dueAtMs: number; readonly run: () => void | Promise<void>; }>();
    const roomReads: number[] = [];
    const refresh = new RtcGroupSnapshotRefresh({
        selfPrincipalId: SELF_PRINCIPAL_ID,
        selfSessionId: SELF_PRINCIPAL_ID,
        refreshGroupSnapshot: async (_roomRef, minSnapshotVersion) => {
            roomReads.push(minSnapshotVersion);
            throw new Error('The server is stopped.');
        },
        timers: {
            nowMs: () => nowMs,
            schedule: (run, delayMs) => {
                const entry = { dueAtMs: nowMs + delayMs, run };
                scheduled.add(entry);
                return () => void scheduled.delete(entry);
            }
        }
    });
    onTestFinished(() => refresh.dispose());
    return {
        refresh,
        roomReads,
        wait: (fromPeerId, frames) =>
            frames.map((frame) => {
                const waiting: { answer: Answer; } = { answer: 'waiting' };
                void judge(refresh, frame, fromPeerId).then((isAdmittedAgain) => {
                    waiting.answer = isAdmittedAgain ? 'admit-again' : 'given-up';
                });
                return waiting;
            }),
        advance: async (elapsedMs) => {
            nowMs += elapsedMs;
            for (const entry of [...scheduled].filter(({ dueAtMs }) => dueAtMs <= nowMs)) {
                scheduled.delete(entry);
                await entry.run();
            }
            await settle();
        },
        scheduledCount: () => scheduled.size
    };
}

/** Hands over a frame the page refused; the admission that refused it began with the room at `authorityBefore`. */
async function judge(
    refresh: RtcGroupSnapshotRefresh,
    message: ALMessage,
    fromPeerId: string,
    authorityBefore = refresh.readRoomAuthority(message)
): Promise<boolean> {
    return await refresh.afterInboundAdmission({ message, acceptance: LAYOUT_AWAITED, fromPeerId, authorityBefore });
}

/** Hands over a frame the app has, which the page took in while it lacked the layout its room names. */
async function judgeShown(refresh: RtcGroupSnapshotRefresh, message: ALMessage): Promise<boolean> {
    const authorityBefore = refresh.readRoomAuthority(message);
    return await refresh.afterInboundAdmission({ message, acceptance: { kind: 'admitted' }, fromPeerId: 'b', authorityBefore });
}

async function readAnswer(answer: Promise<boolean>): Promise<Answer> {
    return await Promise.race([
        answer.then((isAdmittedAgain) => isAdmittedAgain ? 'admit-again' as const : 'given-up' as const),
        settle().then(() => 'waiting' as const)
    ]);
}

function readResourceId(message: ALMessage): string {
    return message.route.resourceId;
}

function countAnswers(frames: readonly { readonly answer: Answer; }[]): { readonly waiting: number; readonly givenUp: number; } {
    return {
        waiting: frames.filter(({ answer }) => answer === 'waiting').length,
        givenUp: frames.filter(({ answer }) => answer === 'given-up').length
    };
}

async function acceptLayout(roomRef: GroupRef, overlayVersion: number): Promise<void> {
    const overlay: OverlayInfo = {
        ...createOriginOverlay(['b', 'c']),
        overlayId: toScopedOverlayId(roomRef),
        groupRef: roomRef,
        overlayVersion
    };
    writeAcceptedServerOverlay(overlay.overlayId, overlay, defaultRepositoryManager);
    await settle();
}

/** The room at `snapshotVersion` reaches the page; it names the accepted layout `layoutVersion`, or none. */
async function acceptRoom(snapshotVersion: number, layoutVersion?: number): Promise<GroupSnapshot> {
    const snapshot = createOriginSnapshot(['a', 'b', 'y'], snapshotVersion);
    const room: GroupSnapshot = {
        ...snapshot,
        group: {
            ...snapshot.group,
            acceptedLayoutIdentity: layoutVersion === undefined
                ? null
                : toOverlayLayoutIdentity({ ...createOriginOverlay([]), overlayVersion: layoutVersion })
        },
        causalRevision: { groupRevision: snapshotVersion, presenceRevision: snapshotVersion }
    };
    setGroupStateSnapshot(room);
    await settle();
    return room;
}

/** The room as a heartbeat answers it: the same revision, each lease further on. */
function toRenewedRoom(room: GroupSnapshot): GroupSnapshot {
    return {
        ...room,
        activeSessions: room.activeSessions.map((session) => ({
            ...session,
            lastHeartbeatAtEpochMs: session.lastHeartbeatAtEpochMs + 20_000,
            expiresAtEpochMs: session.expiresAtEpochMs + 20_000
        }))
    };
}

/** Lets the frames of a test be judged, a few of them in each task. */
async function settle(): Promise<void> {
    for (let task = 0; task < 8; task += 1) {
        await new Promise<void>((resolve) => setImmediate(resolve));
    }
}

function createFrames(count: number, payloadKib = 0, roomRef: GroupRef = ORIGIN_ROOM): readonly ALMessage[] {
    return Array.from({ length: count }, (_, index) => createFrame(`frame-${index}`, { payloadKib, roomRef }));
}

function createFrame(
    resourceId: string,
    options: { readonly roomRef?: GroupRef; readonly payloadKib?: number; } = {}
): ALMessage {
    const roomRef = options.roomRef ?? ORIGIN_ROOM;
    const frame = newALMulticastMessage({
        createdAtEpochMs: START_EPOCH_MS,
        senderId: 'a',
        route: { topicId: 'position', resourceId, contextId: roomRef.groupId },
        groupRef: roomRef,
        typeId: 'position.frame.v1',
        resource: 'x'.repeat((options.payloadKib ?? 0) * 1024),
        options: {}
    });
    return { ...frame, constraints: { ...frame.constraints, expiresAtMs: START_EPOCH_MS + TTL_MS } };
}
