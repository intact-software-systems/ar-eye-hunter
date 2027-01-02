import { describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALQosPolicyRequest } from '@shared/al-contracts/al-policy.ts';
import { createDefaultInMemoryALOutboundRuntimeStores, createVolatileALOutboundMemory } from '@shared/alm/al-runtime-stores.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import type { OverlayInfo } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { RTC_LATE_CHILD_MAX_COPIES } from '@shared/multicast/dispatch-plan/rtc-late-child-copies.ts';

import { conflictOutboundCommitAttempts } from '../alm/outbound-runtime-test-fixture.ts';
import { SimulatedNativeRtcDataChannel } from '../native-rtc-connection-fixture.ts';
import { ROOM_PUBLICATION_CRYPTO } from '../signature/publication-crypto-fixtures.ts';
import { toAcceptedLayout, toPromotedLayout, type RoomLayout, type SessionNextHops } from './rtc-layout-mesh-fixture.ts';
import {
    createOriginOverlay,
    createOriginSnapshot,
    ORIGIN_ROOM,
    toOriginFrozenTargets,
    toOriginSnapshotAfterLeave,
    useFakeClock
} from './rtc-origin-overlay-fixture.ts';
import { signPublication } from './rtc-publication-proof-fixtures.ts';
import { createRtcRelayOverlayFixture, type RtcRelayOverlayFixture, type RtcRelayOverlayFixtureInput } from './rtc-relay-overlay-fixture.ts';

/**
 * The relay `b` below `a`, with the open child `c` and the child `d`, whose channel is still opening when frames arrive.
 */

const TREE = { a: ['b'], b: ['a', 'c', 'd'], c: ['b'], d: ['b'] };
/** The next layout: `d` below `c`, no longer a neighbour of `b`. */
const D_BELOW_C = { a: ['b'], b: ['a', 'c'], c: ['b', 'd'], d: ['c'] };
/** The next layout with `b` below `e`: the old parent `a` is no neighbour of `b`, and `d` stays its child. */
const B_BELOW_E = { a: ['e'], b: ['c', 'd', 'e'], c: ['b'], d: ['b'], e: ['a', 'b'] };
/** A layout that moves `c` alone: `d` stays the child of `b`. */
const C_BELOW_A = { a: ['b', 'c'], b: ['a', 'd'], c: ['a'], d: ['b'] };
/** The room's layout while `d` is away. */
const WITHOUT_D = { a: ['b'], b: ['a', 'c'], c: ['b'] };
/** Two layouts the server makes one after the other. */
const LAYOUT_GAP_MS = 400;
const SETTLE_MS = 3_000;
const KEPT_FRAMES = 128;

interface FrameInput {
    readonly name: string;
    readonly room: GroupRef;
    readonly senderId: string;
    readonly stream: 'live' | 'plain';
    readonly durability: 'volatile' | 'local-checkpoint' | 'local-outbox';
    readonly ttlMs: number;
    /** What the frame's policy asks beside its stream and durability. */
    readonly qos: Pick<ALQosPolicyRequest, 'ack' | 'fanout'>;
}

const PLAIN_FRAME: Omit<FrameInput, 'name'> = { room: ORIGIN_ROOM, senderId: 'a', stream: 'plain', durability: 'volatile', ttlMs: 30_000, qos: {} };
const LIMITED_FANOUT = { fanout: { algo: 'limit', opts: { limit: 2 } } } as const;
/** Another room of the same sessions and tree. */
const OTHER_ROOM: GroupRef = { ...ORIGIN_ROOM, groupId: 'other-room' };
const LIVE_FRAME: Omit<FrameInput, 'name'> = { ...PLAIN_FRAME, stream: 'live' };

/** A copy the parent `a` hands `b`: frozen to every other session and signed, as a relay verifies a room send. */
async function createFrame(input: FrameInput, sessionIds: readonly string[] = Object.keys(TREE)): Promise<ALMessage> {
    const frame = newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: input.senderId,
        route: { topicId: 'position', resourceId: input.name, contextId: 'room' },
        groupRef: input.room,
        typeId: 'position.frame.v1',
        resource: { name: input.name },
        options: {
            reliability: input.qos.ack === undefined ? 'best-effort' : 'at-least-once',
            ...(input.qos.ack === undefined ? { ack: 'none' as const } : {}),
            ttlMs: input.ttlMs,
            qos: {
                ...input.qos,
                durability: { algo: input.durability },
                ...(input.stream === 'live'
                    ? { supersedence: { algo: 'latest-wins', opts: { supersedenceKey: `pose-${input.senderId}` } } }
                    : {})
            }
        }
    });
    return await signPublication(ROOM_PUBLICATION_CRYPTO, {
        ...frame,
        targets: { ...toOriginFrozenTargets(sessionIds.filter((id) => id !== input.senderId), 4), groupRef: input.room },
        constraints: { ...frame.constraints, expiresAtMs: frame.id.ts + input.ttlMs }
    });
}

/** A frame of this session's own, as its page hands it over: neither frozen nor signed. */
async function createOwnFrame(name: string): Promise<ALMessage> {
    const { targets: _targets, proof: _proof, ...frame } = await createFrame({ ...PLAIN_FRAME, senderId: 'b', name });
    return { ...frame, targets: { mode: 'multicast', groupRef: ORIGIN_ROOM } };
}

function createRelay(
    sessionIds: readonly string[] = Object.keys(TREE),
    page: Pick<RtcRelayOverlayFixtureInput, 'openingPeerIds' | 'outboundStores'> = {}
): RtcRelayOverlayFixture {
    return createRtcRelayOverlayFixture({
        selfPeerId: 'b',
        snapshot: createOriginSnapshot(sessionIds, 4),
        neighbourPeerIds: ['a', 'c', 'd'],
        openingPeerIds: page.openingPeerIds ?? ['d'],
        outboundStores: page.outboundStores,
        initialOverlay: createOriginOverlay(TREE.b, TREE),
        overlayIds: [toScopedOverlayId(ORIGIN_ROOM)]
    });
}

/** The relay takes the room's snapshot naming the layout accepted, then the layout, as a promotion reaches it. */
function acceptNextLayout(relay: RtcRelayOverlayFixture, room: GroupSnapshot, layout: RoomLayout): void {
    const { snapshot, overlay } = toAcceptedLayout(room, layout, 'b');
    relay.acceptSnapshot(snapshot);
    relay.acceptOverlay(overlay);
}

function acceptPromotedTree(relay: RtcRelayOverlayFixture, tree: SessionNextHops): void {
    acceptNextLayout(relay, createOriginSnapshot(Object.keys(tree), 4), toPromotedLayout(tree));
}

/** Two promotions of the room 0.4 s apart, the first while the channel to `d` is still closed. */
async function acceptTwoLayouts(relay: RtcRelayOverlayFixture, trees: readonly [SessionNextHops, SessionNextHops]): Promise<void> {
    const room = createOriginSnapshot(Object.keys(TREE), 4);
    const [first, second] = trees.map(toPromotedLayout);
    acceptNextLayout(relay, room, first);
    await vi.advanceTimersByTimeAsync(LAYOUT_GAP_MS);
    acceptNextLayout(relay, room, { ...second, version: first.version + 1 });
}

/** The room names the layout accepted before the relay has it; returns that layout. */
function nameLayoutBeforeItArrives(relay: RtcRelayOverlayFixture, room: GroupSnapshot, layout: RoomLayout): OverlayInfo {
    const { snapshot, overlay } = toAcceptedLayout(room, layout, 'b');
    relay.acceptSnapshotBeforeLayout(snapshot);
    return overlay;
}

/** The room after `d` left and joined again: every version is past the leave's. */
function createSnapshotAfterRejoin(): GroupSnapshot {
    const snapshot = createOriginSnapshot(Object.keys(TREE), 6);
    const { groupRevision, presenceRevision } = snapshot.causalRevision;
    return { ...snapshot, causalRevision: { groupRevision: groupRevision + 2, presenceRevision: presenceRevision + 2 } };
}

/** The other room, with the same sessions in it. */
function toOtherRoomSnapshot(room: GroupSnapshot): GroupSnapshot {
    return {
        ...room,
        group: { ...room.group, ...OTHER_ROOM },
        members: room.members.map((member) => ({ ...member, ...OTHER_ROOM })),
        activeSessions: room.activeSessions.map((session) => ({ ...session, ...OTHER_ROOM }))
    };
}

/** The room after `d` was removed: its session is gone with its place. */
function toSnapshotAfterRemoval(room: GroupSnapshot): GroupSnapshot {
    const left = toOriginSnapshotAfterLeave(room, 'd');
    return {
        ...left,
        members: left.members.map((member) => member.status === 'left' ? { ...member, status: 'removed', removed: member.left, left: null } : member)
    };
}

/** The room with the session still listed, its stay just over. */
function toSnapshotAfterStay(room: GroupSnapshot, sessionId: string): GroupSnapshot {
    return {
        ...room,
        activeSessions: room.activeSessions.map((session) => session.sessionId === sessionId ? { ...session, expiresAtEpochMs: Date.now() } : session)
    };
}

async function readSentNames(relay: RtcRelayOverlayFixture, peerId: string): Promise<readonly string[]> {
    return (await relay.readSent(peerId)).map((message) => message.route.resourceId);
}

/** The relay takes `count` plain frames, one after the other; returns their names. */
async function receiveKeptFrames(relay: RtcRelayOverlayFixture, count: number): Promise<readonly string[]> {
    const names = Array.from({ length: count }, (_, index) => `kept-${index}`);
    await relay.receiveEach(await Promise.all(names.map((name) => createFrame({ ...PLAIN_FRAME, name }))), 'a');
    return names;
}

function getSentNames(relay: RtcRelayOverlayFixture, peerId: string): readonly string[] {
    return relay.getSent(peerId).map((message) => message.route.resourceId);
}

/** The browser refuses every submission of the frame, until the test calls the answer. */
function failSubmissionsOf(name: string): () => void {
    const submit = SimulatedNativeRtcDataChannel.prototype.send;
    const spy = vi.spyOn(SimulatedNativeRtcDataChannel.prototype, 'send').mockImplementation(function (this: SimulatedNativeRtcDataChannel, data) {
        if (String(data).includes(`"${name}"`)) {
            throw new Error('The channel refused the frame.');
        }
        submit.call(this, data);
    });
    return () => void spy.mockRestore();
}

/** The lane to `d` queues its next submission and holds it until its owner cancels it. */
function stallNextSend(relay: RtcRelayOverlayFixture): void {
    vi.spyOn(relay.readLane('d'), 'sendMessage').mockImplementationOnce((_message, options) => {
        const queued = { status: 'queued', reason: undefined, key: undefined, bufferedAmount: 0 } as const;
        options?.signal?.addEventListener('abort', () => options.onSettled?.({ ...queued, status: 'cancelled', submissionAttempted: false }));
        return queued;
    });
}

/** The browser refuses the next frame at its submission. */
function failNextSubmission(): void {
    vi.spyOn(SimulatedNativeRtcDataChannel.prototype, 'send').mockImplementationOnce(() => {
        throw new Error('The channel refused the frame.');
    });
}

/** The lane to `d` queues its next submission and drops it 20 ms later. */
function dropNextQueuedSend(relay: RtcRelayOverlayFixture): void {
    vi.spyOn(relay.readLane('d'), 'sendMessage').mockImplementationOnce((_message, options) => {
        const dropped = { status: 'dropped', submissionAttempted: false, reason: 'queue cleared', key: undefined, bufferedAmount: 0 } as const;
        setTimeout(() => options?.onSettled?.(dropped), 20);
        return { ...dropped, status: 'queued' };
    });
}

function readLeftOutEvents(relay: RtcRelayOverlayFixture) {
    return relay.outboundDiagnostics.filter((event) => event.kind === 'late-child-left-out');
}

describe('a relay whose channel to a child opens after a frame arrived', () => {
    useFakeClock();

    it.each([100, 2_200, 4_900])('gives the child the newest live frame alone, once, when the channel opens after %i ms', async (openMs) => {
        const relay = createRelay();
        const names = ['live-0', 'live-1', 'live-2'];
        for (const name of names) {
            await relay.receive(await createFrame({ ...LIVE_FRAME, name }), 'a');
        }
        await vi.advanceTimersByTimeAsync(openMs);
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect(await readSentNames(relay, 'd')).toEqual(['live-2']);
        expect(await readSentNames(relay, 'c')).toEqual(names);

        await relay.receive(await createFrame({ ...LIVE_FRAME, name: 'live-3' }), 'a');
        await vi.advanceTimersByTimeAsync(SETTLE_MS);
        expect(await readSentNames(relay, 'd')).toEqual(['live-2', 'live-3']);
    });

    it('gives the child the newest live frame of each of 14 origins after 3 s of two frames a second', async () => {
        const origins = ['a', ...Array.from({ length: 13 }, (_, index) => `o${index}`)];
        const sessionIds = [...origins, 'b', 'c', 'd'];
        const relay = createRelay(sessionIds);
        for (let round = 0; round < 6; round++) {
            const frames = await Promise.all(origins.map((senderId) => createFrame({ ...LIVE_FRAME, senderId, name: `${senderId}-${round}` }, sessionIds)));
            await relay.receiveEach(frames, 'a');
            await vi.advanceTimersByTimeAsync(450);
        }
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect([...await readSentNames(relay, 'd')].sort()).toEqual(origins.map((origin) => `${origin}-5`).sort());
        expect(readLeftOutEvents(relay)).toEqual([]);
    });

    it.each(['volatile', 'local-checkpoint', 'local-outbox'] as const)(
        'gives the child every kept %s frame in arrival order, then the frame that arrives as the channel opens',
        async (durability) => {
            const relay = createRelay();
            const names = Array.from({ length: 6 }, (_, index) => `frame-${index}`);
            for (const name of names.slice(0, 5)) {
                await relay.receive(await createFrame({ ...PLAIN_FRAME, durability, name }), 'a');
                await vi.advanceTimersByTimeAsync(170);
            }
            await relay.openEdge('d');
            await relay.receive(await createFrame({ ...PLAIN_FRAME, durability, name: names[5] }), 'a');
            await vi.advanceTimersByTimeAsync(SETTLE_MS);

            expect(await readSentNames(relay, 'd')).toEqual(names);
            expect(await readSentNames(relay, 'c')).toEqual(names);
        }
    );

    it('sends the open child its copy at once, with the late child not named as visited', async () => {
        const relay = createRelay();
        await relay.receive(await createFrame({ ...PLAIN_FRAME, name: 'frame' }), 'a');

        const [copy] = await relay.readSent('c');
        expect(copy.diagnostics?.visitedPeerIds).toEqual(['b', 'c']);
    });

    it('gives the child nothing once the frame expired, and delivers the next frame', async () => {
        const relay = createRelay();
        await relay.receive(await createFrame({ ...PLAIN_FRAME, name: 'expired', ttlMs: 1_000 }), 'a');
        await relay.receive(await createFrame({ ...PLAIN_FRAME, name: 'kept' }), 'a');
        await vi.advanceTimersByTimeAsync(1_500);
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect(await readSentNames(relay, 'd')).toEqual(['kept']);
    });

    it('states a frame whose child\'s channel never opens expired, and serves the open child', async () => {
        const relay = createRelay();
        const frame = await createFrame({ ...PLAIN_FRAME, name: 'frame', ttlMs: 5_000 });
        await relay.receive(frame, 'a');
        await vi.advanceTimersByTimeAsync(6_000);

        expect(await readSentNames(relay, 'c')).toEqual(['frame']);
        expect(await readSentNames(relay, 'd')).toEqual([]);
        expect(relay.outboundSettlements.filter((settled) => settled.kind === 'expired' && settled.msgId === frame.id.msgId))
            .toHaveLength(1);
    });

    it.each([
        { departure: 'left the room', depart: (room: GroupSnapshot) => toOriginSnapshotAfterLeave(room, 'd') },
        { departure: 'was removed from it', depart: toSnapshotAfterRemoval },
        { departure: 'is past the end of its stay', depart: (room: GroupSnapshot) => toSnapshotAfterStay(room, 'd') }
    ])('gives a child that $departure while its frames were kept nothing', async ({ depart }) => {
        const relay = createRelay();
        await relay.receive(await createFrame({ ...PLAIN_FRAME, name: 'plain' }), 'a');
        await relay.receive(await createFrame({ ...LIVE_FRAME, name: 'live' }), 'a');
        await vi.advanceTimersByTimeAsync(1_000);
        relay.acceptSnapshot(depart(createOriginSnapshot(Object.keys(TREE), 4)));
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect(await readSentNames(relay, 'd')).toEqual([]);
        expect(await readSentNames(relay, 'c')).toEqual(['plain', 'live']);
    });

    it('sends nothing once this session left the room', async () => {
        const relay = createRelay();
        await relay.receive(await createFrame({ ...PLAIN_FRAME, name: 'frame' }), 'a');
        relay.acceptSnapshot(toOriginSnapshotAfterLeave(createOriginSnapshot(Object.keys(TREE), 4), 'b'));
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect(await readSentNames(relay, 'd')).toEqual([]);
    });

    it.each([
        { layouts: 'the same tree twice', trees: [TREE, TREE] as const },
        { layouts: 'two trees that keep it below this relay', trees: [C_BELOW_A, TREE] as const }
    ])('gives the child the kept frames once after two new layouts, $layouts', async ({ trees }) => {
        const relay = createRelay();
        for (const [stream, name] of [['plain', 'plain-0'], ['live', 'live-0'], ['plain', 'plain-1'], ['live', 'live-1']] as const) {
            await relay.receive(await createFrame({ ...PLAIN_FRAME, stream, name }), 'a');
        }
        await vi.advanceTimersByTimeAsync(1_000);
        await acceptTwoLayouts(relay, trees);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(await readSentNames(relay, 'd')).toEqual([]);
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        const names = await readSentNames(relay, 'd');
        expect(names.filter((name) => name.startsWith('plain'))).toEqual(['plain-0', 'plain-1']);
        expect(names.filter((name) => name.startsWith('live'))).toEqual(['live-1']);
    });

    it('gives a child that moved below another relay its kept frames once over the replaced layout\'s edge', async () => {
        const relay = createRelay();
        await relay.receive(await createFrame({ ...PLAIN_FRAME, name: 'plain' }), 'a');
        await relay.receive(await createFrame({ ...LIVE_FRAME, name: 'live' }), 'a');
        await acceptTwoLayouts(relay, [TREE, D_BELOW_C]);
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect([...await readSentNames(relay, 'd')].sort()).toEqual(['live', 'plain']);
    });

    it.each([
        { next: 'keeps it below this relay', tree: TREE, arrivesAfterMs: LAYOUT_GAP_MS },
        { next: 'keeps it below this relay and comes after the overlap', tree: TREE, arrivesAfterMs: 16_000 },
        { next: 'moves it below another relay', tree: D_BELOW_C, arrivesAfterMs: LAYOUT_GAP_MS }
    ])(
        'gives the child, whose channel opens before the layout the room names arrives, its kept frame at once and not again when that layout $next',
        async ({ tree, arrivesAfterMs }) => {
            const relay = createRelay();
            await relay.receive(await createFrame({ ...PLAIN_FRAME, name: 'frame' }), 'a');
            const overlay = nameLayoutBeforeItArrives(relay, createOriginSnapshot(Object.keys(TREE), 4), toPromotedLayout(tree));
            await relay.openEdge('d');
            await vi.advanceTimersByTimeAsync(arrivesAfterMs);
            expect(getSentNames(relay, 'd')).toEqual(['frame']);

            relay.acceptOverlay(overlay);
            await vi.advanceTimersByTimeAsync(SETTLE_MS);
            expect(getSentNames(relay, 'd')).toEqual(['frame']);
            expect(getSentNames(relay, 'c')).toEqual(['frame']);
        }
    );

    it('gives a child that a newer layout than the named one moved away its kept frame once over the replaced layout\'s edge', async () => {
        const relay = createRelay();
        const room = createOriginSnapshot(Object.keys(TREE), 4);
        await relay.receive(await createFrame({ ...PLAIN_FRAME, name: 'frame' }), 'a');
        const overtaken = toPromotedLayout(TREE);
        nameLayoutBeforeItArrives(relay, room, overtaken);
        await vi.advanceTimersByTimeAsync(LAYOUT_GAP_MS);
        acceptNextLayout(relay, room, { tree: D_BELOW_C, version: overtaken.version + 1 });
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect(await readSentNames(relay, 'd')).toEqual(['frame']);
    });

    it('gives a child that left the room nothing while the layout the room names has not arrived, nor after', async () => {
        const relay = createRelay();
        await relay.receive(await createFrame({ ...PLAIN_FRAME, name: 'frame' }), 'a');
        const left = toOriginSnapshotAfterLeave(createOriginSnapshot(Object.keys(TREE), 4), 'd');
        const overlay = nameLayoutBeforeItArrives(relay, left, toPromotedLayout(WITHOUT_D));
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(LAYOUT_GAP_MS);
        relay.acceptOverlay(overlay);
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect(getSentNames(relay, 'd')).toEqual([]);
        expect(getSentNames(relay, 'c')).toEqual(['frame']);
    });

    it('sends its own frames and another\'s kept one over the held layout, and none again when the named one arrives', async () => {
        const relay = createRelay();
        await relay.receive(await createFrame({ ...PLAIN_FRAME, name: 'kept' }), 'a');
        const overlay = nameLayoutBeforeItArrives(relay, createOriginSnapshot(Object.keys(TREE), 4), toPromotedLayout(TREE));
        await relay.enqueue(await createOwnFrame('own-closed'));
        await relay.openEdge('d');
        await relay.enqueue(await createOwnFrame('own-open'));
        await vi.advanceTimersByTimeAsync(LAYOUT_GAP_MS);
        expect(getSentNames(relay, 'a')).toEqual(['own-closed', 'own-open']);
        expect(getSentNames(relay, 'd').filter((name) => name !== 'kept')).toEqual(['own-closed', 'own-open']);
        expect(getSentNames(relay, 'd').filter((name) => name === 'kept')).toHaveLength(1);
        const sentOverHeldLayout = getSentNames(relay, 'd');

        relay.acceptOverlay(overlay);
        await vi.advanceTimersByTimeAsync(SETTLE_MS);
        expect(getSentNames(relay, 'c')).toEqual(['kept', 'own-closed', 'own-open']);
        expect(getSentNames(relay, 'd')).toEqual(sentOverHeldLayout);
    });

    it('gives a child that moved below another relay nothing once the replaced layout\'s overlap ended', async () => {
        const relay = createRelay();
        await relay.receive(await createFrame({ ...PLAIN_FRAME, name: 'plain' }), 'a');
        await relay.receive(await createFrame({ ...LIVE_FRAME, name: 'live' }), 'a');
        await acceptTwoLayouts(relay, [D_BELOW_C, D_BELOW_C]);
        await vi.advanceTimersByTimeAsync(16_000);
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect(await readSentNames(relay, 'd')).toEqual([]);
    });

    it.each([
        { opens: 'while it is away', opensAfterRejoin: false },
        { opens: 'after it joined again', opensAfterRejoin: true }
    ])('gives a child that left and joined again 6 s later only what came after, its channel opening $opens', async ({ opensAfterRejoin }) => {
        const relay = createRelay();
        await relay.receive(await createFrame({ ...PLAIN_FRAME, name: 'plain-before' }), 'a');
        await relay.receive(await createFrame({ ...LIVE_FRAME, name: 'live-before' }), 'a');
        const left = toOriginSnapshotAfterLeave(createOriginSnapshot(Object.keys(TREE), 4), 'd');
        acceptNextLayout(relay, left, toPromotedLayout(WITHOUT_D));
        await vi.advanceTimersByTimeAsync(3_000);
        if (!opensAfterRejoin) {
            await relay.openEdge('d');
        }
        await relay.receive(await createFrame({ ...LIVE_FRAME, name: 'live-away' }, Object.keys(WITHOUT_D)), 'a');
        await vi.advanceTimersByTimeAsync(3_000);
        expect(await readSentNames(relay, 'd')).toEqual([]);

        const { tree, version } = toPromotedLayout(TREE);
        acceptNextLayout(relay, createSnapshotAfterRejoin(), { tree, version: version + 1 });
        await relay.receive(await createFrame({ ...LIVE_FRAME, name: 'live-after' }), 'a');
        await vi.advanceTimersByTimeAsync(500);
        if (opensAfterRejoin) {
            await relay.openEdge('d');
        }
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect(await readSentNames(relay, 'd')).toEqual(['live-after']);
        expect(await readSentNames(relay, 'c')).toEqual(['plain-before', 'live-before', 'live-away', 'live-after']);
    });

    it('still gives the child a kept frame whose sender is no neighbour of the relay any more', async () => {
        const sessionIds = Object.keys(B_BELOW_E);
        const relay = createRelay(sessionIds);
        await relay.receive(await createFrame({ ...PLAIN_FRAME, senderId: 'e', name: 'frame' }, sessionIds), 'a');
        acceptPromotedTree(relay, B_BELOW_E);
        await vi.advanceTimersByTimeAsync(16_000);
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect(await readSentNames(relay, 'd')).toEqual(['frame']);
    });

    it('still gives the child a kept frame whose parent left the room', async () => {
        const sessionIds = [...Object.keys(TREE), 'e'];
        const relay = createRelay(sessionIds);
        await relay.receive(await createFrame({ ...PLAIN_FRAME, senderId: 'e', name: 'frame' }, sessionIds), 'a');
        relay.acceptSnapshot(toOriginSnapshotAfterLeave(createOriginSnapshot(sessionIds, 4), 'a'));
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect(await readSentNames(relay, 'd')).toEqual(['frame']);
    });

    it('serves the open child at once while the copies to the late one wait', async () => {
        const relay = createRelay();
        await relay.receive(await createFrame({ ...PLAIN_FRAME, name: 'first' }), 'a');
        await vi.advanceTimersByTimeAsync(1_000);
        const sentAtMs = Date.now();
        await relay.receive(await createFrame({ ...PLAIN_FRAME, name: 'second' }), 'a');

        expect(await readSentNames(relay, 'c')).toEqual(['first', 'second']);
        expect(Date.now() - sentAtMs).toBeLessThanOrEqual(100);
    });

    it('sends a later frame although the receipt of an earlier kept one ran out', async () => {
        const relay = createRelay();
        await relay.receive(await createFrame({ ...PLAIN_FRAME, qos: { ack: { algo: 'subtree' } }, name: 'exhausted' }), 'a');
        await relay.receive(await createFrame({ ...PLAIN_FRAME, name: 'kept' }), 'a');
        await vi.advanceTimersByTimeAsync(9_000);
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect(await readSentNames(relay, 'd')).toEqual(['kept']);
    });

    it('costs a kept copy no more than an attempt every four seconds', async () => {
        const relay = createRelay();
        await relay.receive(await createFrame({ ...PLAIN_FRAME, name: 'frame' }), 'a');
        const readAttempts = () => relay.outboundSettlements.filter((settled) => settled.kind === 'attempt-started').length;
        const before = readAttempts();
        await vi.advanceTimersByTimeAsync(20_000);

        expect(readAttempts() - before).toBeLessThanOrEqual(5);
    });

    it('gives the child 128 kept frames in order within a second of its channel\'s opening', async () => {
        const relay = createRelay();
        const names = await receiveKeptFrames(relay, KEPT_FRAMES);
        await vi.advanceTimersByTimeAsync(10_000);
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(1_000);

        expect(await readSentNames(relay, 'd')).toEqual(names);
    });

    // The first frames arrive while no child's channel is open, the next one once `c`'s is.
    it.each([200, 4_200])('gives a child whose channel opens %i ms after its sibling\'s got a newer frame the older ones first', async (lateMs) => {
        const relay = createRelay(undefined, { openingPeerIds: ['c', 'd'] });
        const names = await receiveKeptFrames(relay, 3);
        await vi.advanceTimersByTimeAsync(1_000);
        await relay.openEdge('c');
        await vi.advanceTimersByTimeAsync(300);
        await relay.receive(await createFrame({ ...PLAIN_FRAME, name: 'newer' }), 'a');
        await vi.advanceTimersByTimeAsync(lateMs);
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect(await readSentNames(relay, 'c')).toEqual([...names, 'newer']);
        expect(await readSentNames(relay, 'd')).toEqual([...names, 'newer']);
    });

    it('gives the child the stored frames of a page that was disposed before those the next page takes', async () => {
        const { backend } = createVolatileALOutboundMemory({ nowMs: Date.now, workNowMs: Date.now }, undefined);
        const openPage = () =>
            createRelay(undefined, {
                outboundStores: createDefaultInMemoryALOutboundRuntimeStores({
                    nowMs: Date.now,
                    canonicalScope: 'browser-session:b',
                    decodePrepared: decodeALOutboundTransportMessage,
                    outboundBackend: backend
                })
            });
        const before = openPage();
        const older = await Promise.all(['older-0', 'older-1'].map((name) => createFrame({ ...PLAIN_FRAME, durability: 'local-outbox', name })));
        await before.receiveEach(older, 'a');
        await vi.advanceTimersByTimeAsync(1_000);
        await before.dispose();
        const after = openPage();
        await after.resumeStoredWork();
        await vi.advanceTimersByTimeAsync(100);
        await after.receive(await createFrame({ ...PLAIN_FRAME, durability: 'local-outbox', name: 'newer' }), 'a');
        await vi.advanceTimersByTimeAsync(1_000);
        await after.openEdge('d');
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect(await readSentNames(after, 'd')).toEqual(['older-0', 'older-1', 'newer']);
    });

    it('serves the open child of a later frame at once while 128 frames wait for the late one', async () => {
        const relay = createRelay();
        await receiveKeptFrames(relay, KEPT_FRAMES);
        for (let waitedMs = 0; waitedMs < 5_000; waitedMs += 500) {
            await vi.advanceTimersByTimeAsync(500);
            const sentAtMs = Date.now();
            const name = `limited-${waitedMs}`;
            await relay.receive(await createFrame({ ...PLAIN_FRAME, qos: LIMITED_FANOUT, name }), 'a');
            expect((await readSentNames(relay, 'c')).at(-1)).toBe(name);
            expect(Date.now() - sentAtMs).toBeLessThanOrEqual(150);
        }
    });

    it.each([
        { failure: 'failed at its submission', fail: failNextSubmission },
        { failure: 'was queued and then not sent', fail: dropNextQueuedSend }
    ])('gives the child its kept frames in order although the first one $failure', async ({ fail }) => {
        const relay = createRelay();
        const names = await receiveKeptFrames(relay, 4);
        fail(relay);
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect(await readSentNames(relay, 'd')).toEqual(names);
    });

    it('gives the child the frames of one room while those of another, which has no layout at all, wait for one', async () => {
        const relay = createRelay();
        const room = createOriginSnapshot(Object.keys(TREE), 4);
        relay.acceptOtherRoom(
            toOtherRoomSnapshot(room),
            { ...createOriginOverlay(TREE.b, TREE), overlayId: OTHER_ROOM.groupId, groupRef: OTHER_ROOM }
        );
        const waiting = Array.from({ length: 5 }, (_, index) => `waiting-${index}`);
        const served = Array.from({ length: 5 }, (_, index) => `served-${index}`);
        for (const index of waiting.keys()) {
            await relay.receive(await createFrame({ ...PLAIN_FRAME, name: waiting[index] }), 'a');
            await relay.receive(await createFrame({ ...PLAIN_FRAME, room: OTHER_ROOM, name: served[index] }), 'a');
        }
        relay.acceptSnapshotBeforeLayout({ ...room, group: { ...room.group, acceptedLayoutIdentity: null } });
        const overlay = nameLayoutBeforeItArrives(relay, room, toPromotedLayout(TREE));
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(500);
        expect(getSentNames(relay, 'd')).toEqual(served);

        relay.acceptOverlay(overlay);
        await vi.advanceTimersByTimeAsync(SETTLE_MS);
        expect(getSentNames(relay, 'd')).toEqual([...served, ...waiting]);
    });

    it('gives the child the frames of one sender while the first of another is stuck in the channel\'s queue', async () => {
        const sessionIds = [...Object.keys(TREE), 'e'];
        const relay = createRelay(sessionIds);
        const names = ['e-0', 'a-0', 'e-1', 'a-1', 'a-2'];
        for (const name of names) {
            await relay.receive(await createFrame({ ...PLAIN_FRAME, senderId: name[0], name }, sessionIds), 'a');
        }
        stallNextSend(relay);
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(500);

        expect(getSentNames(relay, 'd')).toEqual(['a-0', 'a-1', 'a-2']);
    });

    it('gives the child the frames after one the channel keeps refusing, and that one once the channel takes it', async () => {
        const relay = createRelay();
        await relay.receive(await createFrame({ ...PLAIN_FRAME, name: 'refused' }), 'a');
        const names = await receiveKeptFrames(relay, 60);
        const acceptRefused = failSubmissionsOf('refused');
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(400);
        expect(getSentNames(relay, 'd')).toEqual(names);

        await vi.advanceTimersByTimeAsync(5_000);
        acceptRefused();
        await vi.advanceTimersByTimeAsync(SETTLE_MS);
        expect(getSentNames(relay, 'd')).toEqual([...names, 'refused']);
    });

    it('sends the frames after one whose retained forward was refused', async () => {
        const relay = createRelay();
        conflictOutboundCommitAttempts(relay.outboundAdmissionStore, 5);
        await relay.receive(await createFrame({ ...PLAIN_FRAME, name: 'refused' }), 'a');
        relay.acceptSnapshot(toSnapshotAfterStay(createOriginSnapshot(Object.keys(TREE), 4), 'a'));
        await vi.advanceTimersByTimeAsync(SETTLE_MS);
        expect(await readSentNames(relay, 'c')).toEqual([]);
        relay.acceptSnapshot(createSnapshotAfterRejoin());
        await relay.receive(await createFrame({ ...PLAIN_FRAME, name: 'kept' }), 'a');
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect(await readSentNames(relay, 'd')).toEqual(['kept']);
    });

    it.each([
        { opens: 'while it is away', opensAfterRejoin: false },
        { opens: 'after it joined again', opensAfterRejoin: true }
    ])(
        'gives a child that left and joined again within a second, its channel opening $opens, nothing while it is away and no older live frame',
        async ({ opensAfterRejoin }) => {
            const relay = createRelay();
            await relay.receive(await createFrame({ ...PLAIN_FRAME, name: 'plain-before' }), 'a');
            await relay.receive(await createFrame({ ...LIVE_FRAME, name: 'live-before' }), 'a');
            relay.acceptSnapshot(toOriginSnapshotAfterLeave(createOriginSnapshot(Object.keys(TREE), 4), 'd'));
            if (!opensAfterRejoin) {
                await relay.openEdge('d');
            }
            await vi.advanceTimersByTimeAsync(500);
            expect(getSentNames(relay, 'd')).toEqual([]);
            relay.acceptSnapshot(createSnapshotAfterRejoin());
            await relay.receive(await createFrame({ ...LIVE_FRAME, name: 'live-after' }), 'a');
            if (opensAfterRejoin) {
                await relay.openEdge('d');
            }
            await vi.advanceTimersByTimeAsync(SETTLE_MS);

            expect([...await readSentNames(relay, 'd')].sort()).toEqual(['live-after', 'plain-before']);
        }
    );

    it('leaves the late child out of a frame whose fan-out is limited', async () => {
        const relay = createRelay();
        await relay.receive(await createFrame({ ...PLAIN_FRAME, qos: LIMITED_FANOUT, name: 'frame' }), 'a');
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect(await readSentNames(relay, 'c')).toEqual(['frame']);
        expect(await readSentNames(relay, 'd')).toEqual([]);
    });

    it('gives the late child this session\'s own send once its channel opens', async () => {
        const relay = createRelay();
        await relay.enqueue(await createOwnFrame('own'));
        await relay.readSent('c');
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect(await readSentNames(relay, 'c')).toEqual(['own']);
        expect(await readSentNames(relay, 'd')).toEqual(['own']);
    });

    it('ends at once with 128 kept frames when the page disposes the relay, and sends nothing after', async () => {
        const relay = createRelay();
        await receiveKeptFrames(relay, KEPT_FRAMES);
        const disposedAtMs = Date.now();
        await relay.dispose();
        expect(Date.now()).toBe(disposedAtMs);
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect(await readSentNames(relay, 'd')).toEqual([]);
    });

    it('leaves the child out of a frame past the bound, states it, and serves the open child', async () => {
        const relay = createRelay();
        const frames = await Promise.all(
            Array.from({ length: RTC_LATE_CHILD_MAX_COPIES + 1 }, (_, index) => createFrame({ ...PLAIN_FRAME, name: `frame-${index}` }))
        );
        await relay.receiveEach(frames, 'a');
        const live = await createFrame({ ...LIVE_FRAME, name: 'live' });
        await relay.receive(live, 'a');
        const names = frames.map((frame) => frame.route.resourceId);

        expect(readLeftOutEvents(relay)).toEqual([{
            kind: 'late-child-left-out',
            msgId: frames.at(-1)!.id.msgId,
            typeId: 'position.frame.v1',
            childPeerId: 'd',
            limit: RTC_LATE_CHILD_MAX_COPIES,
            traceId: frames.at(-1)!.id.traceId,
            corrId: frames.at(-1)!.id.msgId
        }]);
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(SETTLE_MS);
        expect(await readSentNames(relay, 'c')).toEqual([...names, 'live']);
        const sentToChild = await readSentNames(relay, 'd');
        expect(sentToChild.filter((name) => name !== 'live')).toEqual(names.slice(0, -1));
        expect(sentToChild).toContain('live');
    });
});
