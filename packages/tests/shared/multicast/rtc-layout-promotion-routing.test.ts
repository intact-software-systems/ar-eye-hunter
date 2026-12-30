import { describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import { toTestALIdOfSender } from '../to-test-al-id-of-sender.ts';
import {
    CHAIN_PREVIOUS,
    CHAIN_PROMOTED,
    toAcceptedLayout,
    toPromotedLayout,
    type AcceptedLayout,
    type RoomLayout,
    type SessionNextHops
} from './rtc-layout-mesh-fixture.ts';
import {
    createOriginOverlay,
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    enqueueAndDrain,
    ORIGIN_ROOM,
    readCopies,
    SERVED_REPLACED_LAYOUT_OVERLAP_MS,
    useFakeClock,
    type FrameReliability
} from './rtc-origin-overlay-fixture.ts';
import { createRtcRelayOverlayFixture, type RtcRelayOverlayFixture } from './rtc-relay-overlay-fixture.ts';

/**
 * The server promotes a re-planned layout while a stream runs, with presence unchanged. Each browser switches its
 * routing to the promoted layout at once, while the edges the new layout adds are still being dialled and the edges
 * it drops are still open. These tests state what a viewer of the stream wants across that switch.
 */

const STREAM_SESSION_IDS = ['a', 'b', 'c', 'd'];

const PROMOTED_LAYOUT = toPromotedLayout(CHAIN_PROMOTED);

function readNextHops(tree: SessionNextHops, sessionId: string): readonly string[] {
    return tree[sessionId] ?? [];
}

/**
 * One frame of a position stream, sent many times a second with no receipt. An `at-least-once` frame's failed send is
 * a `planner-drop`; a `best-effort` one fails the same way as `no-route`.
 */
function createPositionFrame(seq: number, reliability: FrameReliability): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: { topicId: 'position', resourceId: `frame-${seq}`, contextId: 'room' },
            groupRef: ORIGIN_ROOM,
            typeId: 'position.frame.v1',
            resource: { seq },
            options: { reliability, ack: 'none', ttlMs: 30_000 }
        }
    );
}

function createDurableFrame(seq: number): ALMessage {
    const frame = createPositionFrame(seq, 'at-least-once');
    return { ...frame, qos: { ...frame.qos, durability: { algo: 'local-outbox' } } };
}

describe.each(['at-least-once', 'best-effort'] as const)(
    'routing a %s frame across a layout promotion while the promoted layout\'s new edges are still opening',
    (reliability) => {
        useFakeClock();

        it('a sender keeps delivering over its previous downstream edge until the new layout\'s edge is open', async () => {
            const snapshot = createOriginSnapshot(STREAM_SESSION_IDS, 4);
            const origin = createRtcOriginOverlayFixture({
                snapshot,
                nextHopPeerIds: readNextHops(CHAIN_PREVIOUS, 'a'),
                nextHopsBySessionId: CHAIN_PREVIOUS
            });
            const promoted = toAcceptedLayout(snapshot, PROMOTED_LAYOUT, 'a');
            origin.groups.accept('room', promoted.snapshot);
            origin.acceptOverlay(promoted.overlay);
            // The edge to `b` the promoted layout drops is still open; the edge to `c` it adds is not open yet.
            expect(origin.ready.peerIds).toEqual(['b']);

            const frame = createPositionFrame(95, reliability);
            const result = await enqueueAndDrain(origin.manager, frame);

            expect(readCopies(origin.channels.b!.sent, frame), JSON.stringify(result.verdict)).toBe(1);
        });

        it('a receiver accepts a frame from its previous parent until its new parent\'s edge is open', async () => {
            const snapshot = createOriginSnapshot(STREAM_SESSION_IDS, 4);
            const origin = createRtcOriginOverlayFixture({
                snapshot,
                nextHopPeerIds: readNextHops(CHAIN_PREVIOUS, 'a'),
                nextHopsBySessionId: CHAIN_PREVIOUS
            });
            const previousParent = createRtcRelayOverlayFixture({
                selfPeerId: 'b',
                snapshot,
                neighbourPeerIds: readNextHops(CHAIN_PREVIOUS, 'b')
            });
            // `c` still holds its edge to its previous parent `b` open, and has promoted the layout that parents it on `a`.
            const receiver = createRtcRelayOverlayFixture({ selfPeerId: 'c', snapshot, neighbourPeerIds: ['b', 'd'] });
            const promoted = toAcceptedLayout(snapshot, PROMOTED_LAYOUT, 'c');
            receiver.acceptSnapshot(promoted.snapshot);
            receiver.acceptOverlay(promoted.overlay);
            const frame = createPositionFrame(95, reliability);
            await enqueueAndDrain(origin.manager, frame);
            await previousParent.receive(origin.channels.b!.sent[0]!, 'a');
            const relayed = (await previousParent.readSent('c')).find((copy) => copy.id.msgId === frame.id.msgId);
            expect(relayed).toBeDefined();

            await receiver.receive(relayed!, 'b');

            expect(readCopies(receiver.delivered, frame), JSON.stringify(receiver.diagnostics.at(-1))).toBe(1);
        });

        it('a relay keeps forwarding to a previous child over the still-open edge until that child\'s new parent edge is open', async () => {
            const snapshot = createOriginSnapshot(STREAM_SESSION_IDS, 4);
            const origin = createRtcOriginOverlayFixture({
                snapshot,
                nextHopPeerIds: readNextHops(CHAIN_PREVIOUS, 'a'),
                nextHopsBySessionId: CHAIN_PREVIOUS
            });
            // `b` still holds its edges to its previous parent `a` and child `c` open, and has promoted the layout that
            // makes it a leaf below `d`; `c`'s new parent edge to `a` is not open yet, so `c` still waits on `b`.
            const relay = createRtcRelayOverlayFixture({ selfPeerId: 'b', snapshot, neighbourPeerIds: readNextHops(CHAIN_PREVIOUS, 'b') });
            const promoted = toAcceptedLayout(snapshot, PROMOTED_LAYOUT, 'b');
            relay.acceptSnapshot(promoted.snapshot);
            relay.acceptOverlay(promoted.overlay);
            const frame = createPositionFrame(95, reliability);
            await enqueueAndDrain(origin.manager, frame);

            await relay.receive(origin.channels.b!.sent[0]!, 'a');

            expect(readCopies(await relay.readSent('c'), frame), JSON.stringify(relay.diagnostics.at(-1))).toBe(1);
        });
    }
);

/** The session of `selfPeerId` once the snapshot naming the promoted layout reached it before that layout: it holds the previous one. */
interface SnapshotFirstPromotion {
    readonly session: RtcRelayOverlayFixture;
    readonly promoted: AcceptedLayout;
}

interface SnapshotFirstOptions {
    readonly replacedLayoutOverlapMs?: number;
    /** The keys the layouts are cached under; absent, the bare room id, which hides the held layout from a sender. */
    readonly overlayIds?: readonly string[];
}

function promoteSnapshotFirst(
    selfPeerId: string,
    snapshot: GroupSnapshot,
    { replacedLayoutOverlapMs = SERVED_REPLACED_LAYOUT_OVERLAP_MS, overlayIds }: SnapshotFirstOptions = {}
): SnapshotFirstPromotion {
    const session = createRtcRelayOverlayFixture({
        selfPeerId,
        snapshot,
        neighbourPeerIds: readNextHops(CHAIN_PREVIOUS, selfPeerId),
        initialOverlay: createOriginOverlay(readNextHops(CHAIN_PREVIOUS, selfPeerId), CHAIN_PREVIOUS),
        replacedLayoutOverlapMs,
        overlayIds
    });
    const promoted = toAcceptedLayout(snapshot, PROMOTED_LAYOUT, selfPeerId);
    session.acceptSnapshotBeforeLayout(promoted.snapshot);
    return { session, promoted };
}

/** The room names no layout for a while, which ends the held one, and then `promoted`, which has not arrived. */
function endLayoutBeforePromotion(session: RtcRelayOverlayFixture, snapshot: GroupSnapshot, promoted: AcceptedLayout): void {
    session.acceptSnapshotBeforeLayout({ ...snapshot, group: { ...snapshot.group, acceptedLayoutIdentity: null } });
    session.acceptSnapshotBeforeLayout(promoted.snapshot);
}

/** A second re-plan, one version past the promoted layout, that brings back neither edge the first one dropped. */
const NEWER_LAYOUT: RoomLayout = { tree: { a: ['d'], b: ['d'], c: ['d'], d: ['a', 'b', 'c'] }, version: PROMOTED_LAYOUT.version + 1 };

/** How long after the first snapshot the second change comes. */
const SECOND_CHANGE_AFTER_MS = 400;

interface NewerLayoutArrival {
    readonly selfPeerId: string;
    readonly snapshot: GroupSnapshot;
    /** Whether a group snapshot names the newer layout before it arrives. */
    readonly namedAgain: boolean;
}

/** The newer layout reaches a session that still holds the previous one; the snapshot it holds then names that layout. */
function acceptNewerLayout(session: RtcRelayOverlayFixture, { selfPeerId, snapshot, namedAgain }: NewerLayoutArrival): void {
    const newer = toAcceptedLayout(snapshot, NEWER_LAYOUT, selfPeerId);
    if (namedAgain) {
        session.acceptSnapshotBeforeLayout(newer.snapshot);
    }
    session.acceptOverlay(newer.overlay);
    session.acceptSnapshot(newer.snapshot);
}

function withoutMember(room: GroupSnapshot, principalId: string): GroupSnapshot {
    return { ...room, members: room.members.filter((member) => member.principalId !== principalId) };
}

/** The frame `b` relays to `c` over the previous layout, as `b` forwards the origin's copy. */
async function relayOverPreviousLayout(frame: ALMessage, snapshot: GroupSnapshot): Promise<ALMessage> {
    const origin = createRtcOriginOverlayFixture({
        snapshot,
        nextHopPeerIds: readNextHops(CHAIN_PREVIOUS, 'a'),
        nextHopsBySessionId: CHAIN_PREVIOUS
    });
    const previousParent = createRtcRelayOverlayFixture({ selfPeerId: 'b', snapshot, neighbourPeerIds: readNextHops(CHAIN_PREVIOUS, 'b') });
    await enqueueAndDrain(origin.manager, frame);
    await previousParent.receive(origin.channels.b!.sent[0]!, 'a');
    const relayed = (await previousParent.readSent('c')).find((copy) => copy.id.msgId === frame.id.msgId);
    expect(relayed).toBeDefined();
    return relayed!;
}

/** The origin's copy of `frame` to `b`, sent over the previous layout. */
async function sendOverPreviousLayout(frame: ALMessage, snapshot: GroupSnapshot): Promise<ALMessage> {
    const origin = createRtcOriginOverlayFixture({
        snapshot,
        nextHopPeerIds: readNextHops(CHAIN_PREVIOUS, 'a'),
        nextHopsBySessionId: CHAIN_PREVIOUS
    });
    await enqueueAndDrain(origin.manager, frame);
    return origin.channels.b!.sent[0]!;
}

describe('a promotion a browser learns of snapshot first, before the promoted layout reaches it', () => {
    useFakeClock();

    it('a receiver accepts a frame its previous parent relays once the promoted layout arrives', async () => {
        const snapshot = createOriginSnapshot(STREAM_SESSION_IDS, 4);
        const frame = createPositionFrame(96, 'at-least-once');
        const relayed = await relayOverPreviousLayout(frame, snapshot);
        const { session: receiver, promoted } = promoteSnapshotFirst('c', snapshot);
        receiver.acceptOverlay(promoted.overlay);

        await receiver.receive(relayed, 'b');

        expect(readCopies(receiver.delivered, frame), JSON.stringify(receiver.diagnostics.at(-1))).toBe(1);
    });

    it('a relay forwards to its previous child in the first half of the overlap once the promoted layout arrives', async () => {
        const snapshot = createOriginSnapshot(STREAM_SESSION_IDS, 4);
        const frame = createPositionFrame(97, 'at-least-once');
        const copy = await sendOverPreviousLayout(frame, snapshot);
        const { session: relay, promoted } = promoteSnapshotFirst('b', snapshot);
        relay.acceptOverlay(promoted.overlay);

        await relay.receive(copy, 'a');

        expect(readCopies(await relay.readSent('c'), frame), JSON.stringify(relay.diagnostics.at(-1))).toBe(1);
    });

    it('a relay counts the overlap from the promoted layout\'s arrival, however long that took', async () => {
        const snapshot = createOriginSnapshot(STREAM_SESSION_IDS, 4);
        const first = createPositionFrame(98, 'at-least-once');
        const second = createPositionFrame(981, 'at-least-once');
        const copies = [await sendOverPreviousLayout(first, snapshot), await sendOverPreviousLayout(second, snapshot)];
        const { session: relay, promoted } = promoteSnapshotFirst('b', snapshot);
        vi.setSystemTime(Date.now() + SERVED_REPLACED_LAYOUT_OVERLAP_MS);
        relay.acceptOverlay(promoted.overlay);

        await relay.receive(copies[0]!, 'a');
        vi.setSystemTime(Date.now() + SERVED_REPLACED_LAYOUT_OVERLAP_MS / 2);
        await relay.receive(copies[1]!, 'a');

        expect(readCopies(await relay.readSent('c'), first), JSON.stringify(relay.diagnostics.at(-1))).toBe(1);
        expect(readCopies(await relay.readSent('c'), second)).toBe(0);
    });

    it('while the promoted layout has not arrived, admits, delivers and forwards over the held one', async () => {
        const snapshot = createOriginSnapshot(STREAM_SESSION_IDS, 4);
        const frame = createPositionFrame(99, 'at-least-once');
        const relayed = await relayOverPreviousLayout(frame, snapshot);
        const copy = await sendOverPreviousLayout(frame, snapshot);
        const { session: receiver } = promoteSnapshotFirst('c', snapshot);
        const { session: relay } = promoteSnapshotFirst('b', snapshot);
        vi.setSystemTime(Date.now() + SERVED_REPLACED_LAYOUT_OVERLAP_MS);

        expect(receiver.readRoomAdmission(relayed, 'b')).toMatchObject({ kind: 'authorized' });
        await receiver.receive(relayed, 'b');
        await relay.receive(copy, 'a');

        expect(readCopies(receiver.delivered, frame)).toBe(1);
        expect(readCopies(await receiver.readSent('d'), frame)).toBe(1);
        expect(readCopies(await relay.readSent('c'), frame)).toBe(1);
    });

    it('while no layout is held at all, admits no relayed frame and forwards nothing', async () => {
        const snapshot = createOriginSnapshot(STREAM_SESSION_IDS, 4);
        const frame = createPositionFrame(99, 'at-least-once');
        const relayed = await relayOverPreviousLayout(frame, snapshot);
        const copy = await sendOverPreviousLayout(frame, snapshot);
        const { session: receiver, promoted: receiverLayout } = promoteSnapshotFirst('c', snapshot);
        const { session: relay, promoted: relayLayout } = promoteSnapshotFirst('b', snapshot);
        endLayoutBeforePromotion(receiver, snapshot, receiverLayout);
        endLayoutBeforePromotion(relay, snapshot, relayLayout);

        expect(receiver.readRoomAdmission(relayed, 'b')).toEqual({
            kind: 'pending',
            reason: 'Awaiting server room relay authority'
        });
        await receiver.receive(relayed, 'b');
        await relay.receive(copy, 'a');

        expect(readCopies(receiver.delivered, frame)).toBe(0);
        expect(readCopies(await relay.readSent('c'), frame)).toBe(0);
    });

    it('a frame from a relay that only the promoted layout gives it is pending until that layout arrives, and refused before it was named', async () => {
        const snapshot = createOriginSnapshot(STREAM_SESSION_IDS, 4);
        const relayed = await relayOverPreviousLayout(createPositionFrame(109, 'at-least-once'), snapshot);
        const fromNewParent: ALMessage = { ...relayed, forwarding: { ...relayed.forwarding, nextHopPeerIds: ['b'] } };
        const receiver = createRtcRelayOverlayFixture({
            selfPeerId: 'b',
            snapshot,
            neighbourPeerIds: ['a', 'c', 'd'],
            initialOverlay: createOriginOverlay(readNextHops(CHAIN_PREVIOUS, 'b'), CHAIN_PREVIOUS)
        });
        const promoted = toAcceptedLayout(snapshot, PROMOTED_LAYOUT, 'b');

        expect(receiver.readRoomAdmission(fromNewParent, 'd')).toMatchObject({ kind: 'unauthorized', cause: 'edge-unavailable' });
        receiver.acceptSnapshotBeforeLayout(promoted.snapshot);
        expect(receiver.readRoomAdmission(fromNewParent, 'd')).toEqual({
            kind: 'pending',
            reason: 'Awaiting the accepted layout the room names'
        });
        await receiver.receive(fromNewParent, 'd');
        expect(readCopies(receiver.delivered, relayed)).toBe(0);

        receiver.acceptOverlay(promoted.overlay);
        await receiver.receive(fromNewParent, 'd');
        expect(readCopies(receiver.delivered, relayed), JSON.stringify(receiver.diagnostics.at(-1))).toBe(1);
    });

    it('while the promoted layout has not arrived, a durable own send waits for it, as it does while no layout is held at all', async () => {
        const snapshot = createOriginSnapshot(STREAM_SESSION_IDS, 4);
        const frame = createDurableFrame(105);
        const overlayIds = [toScopedOverlayId(ORIGIN_ROOM)];
        const { session: holding } = promoteSnapshotFirst('a', snapshot, { overlayIds });
        const { session: withoutLayout, promoted } = promoteSnapshotFirst('a', snapshot, { overlayIds });
        endLayoutBeforePromotion(withoutLayout, snapshot, promoted);

        const waiting = { kind: 'admitted', durable: true, queuedAttempts: 0 };
        expect((await holding.enqueue(frame)).verdict).toEqual(waiting);
        expect((await withoutLayout.enqueue(frame)).verdict).toEqual(waiting);
        expect(readCopies(holding.getSent('b'), frame)).toBe(0);
    });

    it('a receiver still admits its previous parent for one overlap from an arrival later than one overlap after the naming', async () => {
        const snapshot = createOriginSnapshot(STREAM_SESSION_IDS, 4);
        const frame = createPositionFrame(100, 'at-least-once');
        const relayed = await relayOverPreviousLayout(frame, snapshot);
        const { session: receiver, promoted } = promoteSnapshotFirst('c', snapshot);
        const arrivedAtMs = Date.now() + SERVED_REPLACED_LAYOUT_OVERLAP_MS;
        vi.setSystemTime(arrivedAtMs);
        receiver.acceptOverlay(promoted.overlay);

        await receiver.receive(relayed, 'b');

        expect(readCopies(receiver.delivered, frame)).toBe(1);
        vi.setSystemTime(arrivedAtMs + SERVED_REPLACED_LAYOUT_OVERLAP_MS - 1);
        expect(receiver.readRoomAdmission(relayed, 'b')).toMatchObject({ kind: 'authorized' });
        vi.setSystemTime(arrivedAtMs + SERVED_REPLACED_LAYOUT_OVERLAP_MS);
        expect(receiver.readRoomAdmission(relayed, 'b')).toMatchObject({ kind: 'unauthorized', cause: 'edge-unavailable' });
    });

    it('with an overlap of 0, refuses the previous parent\'s relayed frame as main does', async () => {
        const snapshot = createOriginSnapshot(STREAM_SESSION_IDS, 4);
        const frame = createPositionFrame(101, 'at-least-once');
        const relayed = await relayOverPreviousLayout(frame, snapshot);
        const { session: receiver, promoted } = promoteSnapshotFirst('c', snapshot, { replacedLayoutOverlapMs: 0 });
        receiver.acceptOverlay(promoted.overlay);

        expect(receiver.readRoomAdmission(relayed, 'b')).toMatchObject({ kind: 'unauthorized', cause: 'edge-unavailable' });
        await receiver.receive(relayed, 'b');

        expect(readCopies(receiver.delivered, frame)).toBe(0);
    });

    it.each([
        {
            change: 'its session leaves the room',
            without: (room: GroupSnapshot): GroupSnapshot => ({
                ...room,
                activeSessions: room.activeSessions.filter((session) => session.sessionId !== 'b')
            })
        },
        {
            change: 'its member is expelled',
            without: (room: GroupSnapshot): GroupSnapshot => withoutMember(room, 'b')
        }
    ])('refuses the previous parent\'s relayed frame when $change between the naming and the arrival', async ({ without }) => {
        const snapshot = createOriginSnapshot(STREAM_SESSION_IDS, 4);
        const frame = createPositionFrame(102, 'at-least-once');
        const relayed = await relayOverPreviousLayout(frame, snapshot);
        const { session: receiver, promoted } = promoteSnapshotFirst('c', snapshot);
        receiver.acceptSnapshot(without(promoted.snapshot));
        receiver.acceptOverlay(promoted.overlay);

        expect(receiver.readRoomAdmission(relayed, 'b')).toMatchObject({ kind: 'unauthorized' });
        await receiver.receive(relayed, 'b');

        expect(readCopies(receiver.delivered, frame)).toBe(0);
    });

    describe.each([
        { path: 'before the named one', namedAgain: false },
        { path: 'after a second snapshot named it', namedAgain: true }
    ])('when a newer layout than the one first named arrives $path', ({ namedAgain }) => {
        it('a receiver admits a frame its previous parent relays for the whole overlap, counted from the arrival', async () => {
            const snapshot = createOriginSnapshot(STREAM_SESSION_IDS, 4);
            const frame = createPositionFrame(106, 'at-least-once');
            const relayed = await relayOverPreviousLayout(frame, snapshot);
            const { session: receiver } = promoteSnapshotFirst('c', snapshot);
            vi.setSystemTime(Date.now() + SECOND_CHANGE_AFTER_MS);
            const arrivedAtMs = Date.now();
            acceptNewerLayout(receiver, { selfPeerId: 'c', snapshot, namedAgain });

            await receiver.receive(relayed, 'b');

            expect(readCopies(receiver.delivered, frame), JSON.stringify(receiver.diagnostics.at(-1))).toBe(1);
            vi.setSystemTime(arrivedAtMs + SERVED_REPLACED_LAYOUT_OVERLAP_MS - 1);
            expect(receiver.readRoomAdmission(relayed, 'b')).toMatchObject({ kind: 'authorized' });
            vi.setSystemTime(arrivedAtMs + SERVED_REPLACED_LAYOUT_OVERLAP_MS);
            expect(receiver.readRoomAdmission(relayed, 'b')).toMatchObject({ kind: 'unauthorized', cause: 'edge-unavailable' });
        });

        it('a relay forwards to its previous child', async () => {
            const snapshot = createOriginSnapshot(STREAM_SESSION_IDS, 4);
            const frame = createPositionFrame(107, 'at-least-once');
            const copy = await sendOverPreviousLayout(frame, snapshot);
            const { session: relay } = promoteSnapshotFirst('b', snapshot);
            vi.setSystemTime(Date.now() + SECOND_CHANGE_AFTER_MS);
            acceptNewerLayout(relay, { selfPeerId: 'b', snapshot, namedAgain });

            await relay.receive(copy, 'a');

            expect(readCopies(await relay.readSent('c'), frame), JSON.stringify(relay.diagnostics.at(-1))).toBe(1);
        });

        it('neither sends to nor admits a previous neighbour whose member was removed meanwhile', async () => {
            const snapshot = createOriginSnapshot(STREAM_SESSION_IDS, 4);
            const frame = createPositionFrame(108, 'at-least-once');
            const copy = await sendOverPreviousLayout(frame, snapshot);
            const relayed = await relayOverPreviousLayout(frame, snapshot);
            const { session: relay } = promoteSnapshotFirst('b', snapshot);
            acceptNewerLayout(relay, { selfPeerId: 'b', snapshot: withoutMember(snapshot, 'c'), namedAgain });
            const { session: receiver } = promoteSnapshotFirst('c', snapshot);
            acceptNewerLayout(receiver, { selfPeerId: 'c', snapshot: withoutMember(snapshot, 'b'), namedAgain });

            await relay.receive(copy, 'a');
            await receiver.receive(relayed, 'b');

            expect(readCopies(await relay.readSent('c'), frame)).toBe(0);
            expect(readCopies(receiver.delivered, frame)).toBe(0);
        });
    });

    it('admits the previous parent\'s relayed frame for one overlap when the clock stepped back between the naming and the arrival', async () => {
        const snapshot = createOriginSnapshot(STREAM_SESSION_IDS, 4);
        const frame = createPositionFrame(103, 'at-least-once');
        const relayed = await relayOverPreviousLayout(frame, snapshot);
        const { session: receiver, promoted } = promoteSnapshotFirst('c', snapshot);
        const arrivedAtMs = Date.now() - 1_000;
        vi.setSystemTime(arrivedAtMs);
        receiver.acceptOverlay(promoted.overlay);

        await receiver.receive(relayed, 'b');

        expect(readCopies(receiver.delivered, frame), JSON.stringify(receiver.diagnostics.at(-1))).toBe(1);
        vi.setSystemTime(arrivedAtMs + SERVED_REPLACED_LAYOUT_OVERLAP_MS);
        expect(receiver.readRoomAdmission(relayed, 'b')).toMatchObject({ kind: 'unauthorized', cause: 'edge-unavailable' });
    });

    it('after the clock steps back by X, the overlap reopens when the reading returns to the arrival, for the rest of the bound', async () => {
        const snapshot = createOriginSnapshot(STREAM_SESSION_IDS, 4);
        const relayed = await relayOverPreviousLayout(createPositionFrame(104, 'at-least-once'), snapshot);
        const arrivedAtMs = Date.now();
        const { session: receiver, promoted } = promoteSnapshotFirst('c', snapshot);
        receiver.acceptOverlay(promoted.overlay);
        const steppedBackMs = 5_000;

        const admissionAt = (nowMs: number) => {
            vi.setSystemTime(nowMs);
            return receiver.readRoomAdmission(relayed, 'b').kind;
        };

        expect(admissionAt(arrivedAtMs + 1_000)).toBe('authorized');
        expect(admissionAt(arrivedAtMs + 1_000 - steppedBackMs)).toBe('unauthorized');
        expect(admissionAt(arrivedAtMs - 1)).toBe('unauthorized');
        expect(admissionAt(arrivedAtMs)).toBe('authorized');
        expect(admissionAt(arrivedAtMs + SERVED_REPLACED_LAYOUT_OVERLAP_MS - 1)).toBe('authorized');
        expect(admissionAt(arrivedAtMs + SERVED_REPLACED_LAYOUT_OVERLAP_MS)).toBe('unauthorized');
    });
});

describe('two re-plans whose layouts both reach a browser before the snapshot that names the first of them', () => {
    useFakeClock();

    /** `b` and `c` are neighbours in the first re-planned layout alone: neither in the layout before nor in the one after. */
    const BEFORE: SessionNextHops = { a: ['b', 'd'], b: ['a'], c: ['d'], d: ['a', 'c'] };
    const FIRST: RoomLayout = { tree: { a: ['b'], b: ['a', 'c'], c: ['b', 'd'], d: ['c'] }, version: 2 };
    const SECOND: RoomLayout = { tree: BEFORE, version: 3 };
    const FRAME_SEQ = 110;

    interface SkippedLayoutRun {
        readonly receiver: RtcRelayOverlayFixture;
        /** The frame `b` relays to `c` over the first layout. */
        readonly relayed: ALMessage;
        readonly first: AcceptedLayout;
        readonly second: AcceptedLayout;
    }

    async function receiveBothLayouts(): Promise<SkippedLayoutRun> {
        const snapshot = createOriginSnapshot(STREAM_SESSION_IDS, 4);
        const relayed = await relayOverPreviousLayout(createPositionFrame(FRAME_SEQ, 'best-effort'), snapshot);
        const receiver = createRtcRelayOverlayFixture({
            selfPeerId: 'c',
            snapshot,
            neighbourPeerIds: ['b', 'd'],
            initialOverlay: createOriginOverlay(readNextHops(BEFORE, 'c'), BEFORE)
        });
        const first = toAcceptedLayout(snapshot, FIRST, 'c');
        const second = toAcceptedLayout(snapshot, SECOND, 'c');
        receiver.acceptPlannedOverlay(first.overlay);
        receiver.acceptPlannedOverlay(second.overlay);
        return { receiver, relayed, first, second };
    }

    it('a receiver takes a relayed frame of the first layout while a snapshot names that layout', async () => {
        const { receiver, relayed, first } = await receiveBothLayouts();
        receiver.acceptSnapshotBeforeLayout(first.snapshot);

        await receiver.receive(relayed, 'b');

        expect(readCopies(receiver.delivered, relayed), JSON.stringify(receiver.diagnostics.at(-1))).toBe(1);
    });

    it('a receiver takes a relayed frame of the first layout for one overlap after the second replaced it', async () => {
        const { receiver, relayed, first, second } = await receiveBothLayouts();
        receiver.acceptSnapshotBeforeLayout(first.snapshot);
        vi.setSystemTime(Date.now() + SECOND_CHANGE_AFTER_MS);
        receiver.acceptSnapshotBeforeLayout(second.snapshot);
        const replacedAtMs = Date.now();

        await receiver.receive(relayed, 'b');

        expect(readCopies(receiver.delivered, relayed), JSON.stringify(receiver.diagnostics.at(-1))).toBe(1);
        vi.setSystemTime(replacedAtMs + SERVED_REPLACED_LAYOUT_OVERLAP_MS - 1);
        expect(receiver.readRoomAdmission(relayed, 'b')).toMatchObject({ kind: 'authorized' });
        // Both layouts and both snapshots once more do not start the time again.
        receiver.acceptPlannedOverlay(first.overlay);
        receiver.acceptPlannedOverlay(second.overlay);
        receiver.acceptSnapshotBeforeLayout(second.snapshot);
        vi.setSystemTime(replacedAtMs + SERVED_REPLACED_LAYOUT_OVERLAP_MS);
        expect(receiver.readRoomAdmission(relayed, 'b')).toMatchObject({ kind: 'unauthorized', cause: 'edge-unavailable' });
    });

    it('a receiver refuses the first layout\'s neighbour when no snapshot named that layout', async () => {
        const { receiver, relayed, second } = await receiveBothLayouts();
        expect(receiver.readRoomAdmission(relayed, 'b')).toMatchObject({ kind: 'unauthorized', cause: 'edge-unavailable' });
        receiver.acceptSnapshotBeforeLayout(second.snapshot);

        expect(receiver.readRoomAdmission(relayed, 'b')).toMatchObject({ kind: 'unauthorized', cause: 'edge-unavailable' });
    });

    it.each([
        { change: 'its member was removed', without: (room: GroupSnapshot): GroupSnapshot => withoutMember(room, 'b') },
        {
            change: 'its session ended',
            without: (room: GroupSnapshot): GroupSnapshot => ({
                ...room,
                activeSessions: room.activeSessions.filter((session) => session.sessionId !== 'b')
            })
        }
    ])('neither takes a frame from the first layout\'s neighbour nor sends it one once $change', async ({ without }) => {
        const { receiver, relayed, first, second } = await receiveBothLayouts();
        receiver.acceptSnapshotBeforeLayout(first.snapshot);
        receiver.acceptSnapshotBeforeLayout(second.snapshot);
        expect(receiver.readRoomAdmission(relayed, 'b')).toMatchObject({ kind: 'authorized' });

        receiver.acceptSnapshotBeforeLayout(without(second.snapshot));
        await receiver.receive(relayed, 'b');
        const own = { ...createPositionFrame(FRAME_SEQ + 1, 'best-effort') };
        await receiver.enqueue({ ...own, id: toTestALIdOfSender(own.id, 'c') });

        expect(receiver.readRoomAdmission(relayed, 'b')).toMatchObject({ kind: 'unauthorized' });
        expect(readCopies(receiver.delivered, relayed)).toBe(0);
        expect(await receiver.readSent('b')).toEqual([]);
        expect(await receiver.readSent('d')).toHaveLength(1);
    });
});
