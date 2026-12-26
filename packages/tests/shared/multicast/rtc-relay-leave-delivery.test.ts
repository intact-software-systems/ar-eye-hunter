import { describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_LIVE_CHANNEL_TTL_MS } from '@shared/al-contracts/resolve-al-channel-send-defaults.ts';
import type { ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { computeReplacedLayoutForwardingMs } from '@shared/multicast/room-authority/resolve-rtc-room-routing-edges.ts';

import { ROOM_PUBLICATION_CRYPTO } from '../signature/publication-crypto-fixtures.ts';
import {
    acceptMeshLayout,
    createLayoutMesh,
    exchangeUntilQuiet,
    readAdmissionReasons,
    toAcceptedLayout,
    toOpenEdgePeerIds,
    toPromotedLayout,
    type LayoutMesh,
    type SessionNextHops
} from './rtc-layout-mesh-fixture.ts';
import {
    createOriginSnapshot,
    enqueueAndDrain,
    ORIGIN_ROOM,
    readCopies,
    SERVED_REPLACED_LAYOUT_OVERLAP_MS,
    toOriginFrozenTargets,
    toOriginSnapshotAfterLeave,
    toOriginSnapshotWhileDraining,
    useFakeClock
} from './rtc-origin-overlay-fixture.ts';
import { signPublication } from './rtc-publication-proof-fixtures.ts';

/**
 * The relay `b` of the chain `a`, `b`, `c` leaves the room. Under O1 a relay's `rooms.leave` drains first: the server
 * promotes a layout without it while it is still an active member that relays, and it writes its departure only after
 * the forwarding half of the overlap. These cases pin both ends of that: a live frame sent at each step of the drain
 * reaches the subscriber `c` below the relay, and a relay whose departure the room has seen is never trusted.
 */

const SESSION_IDS = ['a', 'b', 'c'];

const RELAY_CHAIN: SessionNextHops = { a: ['b'], b: ['a', 'c'], c: ['b'] };

/** The layout the server plans once `b` has left: `c` hangs below the origin. */
const AFTER_LEAVE: SessionNextHops = { a: ['c'], c: ['a'] };

const EXCHANGE_COPY_BUDGET = 20;

/** The open edges of each session: the relay chain's, and those of every further layout given, as early dial leaves them. */
function createRelayChainMesh(earlyDialled: readonly SessionNextHops[]): LayoutMesh {
    return createLayoutMesh({
        snapshot: createOriginSnapshot(SESSION_IDS, 4),
        initialTree: RELAY_CHAIN,
        sessionIds: SESSION_IDS,
        openEdgePeerIds: (sessionId) => toOpenEdgePeerIds(sessionId, [RELAY_CHAIN, ...earlyDialled]),
        copyBudget: EXCHANGE_COPY_BUDGET
    });
}

/** `a` and `c` take the snapshot without `b`; `b` itself has not seen its own leave yet. */
function acceptLeaveAtOriginAndSubscriber(mesh: LayoutMesh): ReturnType<typeof toOriginSnapshotAfterLeave> {
    const afterLeave = toOriginSnapshotAfterLeave(mesh.snapshot, 'b');
    mesh.origin.groups.accept('room', afterLeave);
    mesh.peers.get('c')!.acceptSnapshot(afterLeave);
    return afterLeave;
}

/** `b`'s lanes close: no edge of the mesh reaches `b` any more, nor leaves it. */
async function closeRelayEdges(mesh: LayoutMesh): Promise<LayoutMesh> {
    mesh.origin.ready.peerIds = mesh.origin.ready.peerIds.filter((peerId) => peerId !== 'b');
    await mesh.peers.get('c')!.closeEdge('b');
    const edges = new Map(
        [...mesh.edges]
            .filter(([fromPeerId]) => fromPeerId !== 'b')
            .map(([fromPeerId, toPeerIds]) => [fromPeerId, toPeerIds.filter((toPeerId) => toPeerId !== 'b')])
    );
    return { ...mesh, edges };
}

/** Within this time of a channel's opening, the copies kept for it have left. */
const LATE_COPIES_LEFT_MS = 100;

/** One frame of a live position stream: best-effort, no receipt, volatile, stale after a second. */
function createLiveFrame(resourceId: string): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: { topicId: 'position', resourceId, contextId: 'room' },
            groupRef: ORIGIN_ROOM,
            typeId: 'position.frame.v1',
            resource: { resourceId },
            options: {
                reliability: 'best-effort',
                ack: 'none',
                ttlMs: AL_LIVE_CHANNEL_TTL_MS,
                qos: { durability: { algo: 'volatile' } }
            }
        }
    );
}

/**
 * The copy the origin sent `b` over the relay chain before `b` left, which `b` is still to relay: frozen and signed with
 * the key the room registers for `a`, as every RTC room send is.
 */
async function toCopyBeforeLeave(frame: ALMessage): Promise<ALMessage> {
    const signed = await signPublication(ROOM_PUBLICATION_CRYPTO, { ...frame, targets: toOriginFrozenTargets(['b', 'c'], 4) });
    return { ...signed, forwarding: { overlayId: 'room', nextHopPeerIds: ['b'] }, diagnostics: { visitedPeerIds: ['a', 'b'] } };
}

/**
 * What each session did with the frame, for a failure message, and the subscriber's room verdict now for a copy of it
 * from each of its possible parents, whether or not one was carried.
 */
function describeFrame(mesh: LayoutMesh, frame: ALMessage, sent: ALOutboundEnqueueResult): string {
    const subscriber = mesh.peers.get('c')!;
    return JSON.stringify({
        originVerdict: sent.verdict,
        originCopies: Object.fromEntries(['b', 'c'].map((peerId) => [peerId, readCopies(mesh.origin.channels[peerId]!.sent, frame)])),
        relayAdmission: readAdmissionReasons(mesh.peers.get('b')!, frame),
        subscriberAdmission: readAdmissionReasons(subscriber, frame),
        subscriberVerdictFromA: subscriber.readRoomAdmission(frame, 'a').kind,
        subscriberVerdictFromB: subscriber.readRoomAdmission(frame, 'b')
    });
}

describe('a relay whose departure the room has seen', () => {
    useFakeClock();

    // `b` has not torn down yet: its lanes to `a` and `c` are still open, and it still holds the room with itself in it
    // and the relay chain, so it relays a copy it is given. Its departure reached `a` and `c` first.
    it('is never trusted: the origin routes nothing through it and the subscriber refuses the copy it relays', async () => {
        const mesh = createRelayChainMesh([]);
        acceptLeaveAtOriginAndSubscriber(mesh);
        const frame = createLiveFrame('relay-departed');

        const sent = await enqueueAndDrain(mesh.origin.manager, frame);
        await mesh.peers.get('b')!.receive(await toCopyBeforeLeave(frame), 'a');
        await exchangeUntilQuiet(mesh);

        const subscriber = mesh.peers.get('c')!;
        const description = describeFrame(mesh, frame, sent);
        expect(sent.verdict, description).toMatchObject({ kind: 'unroutable', reason: 'no-route' });
        expect(readCopies(mesh.origin.channels.b!.sent, frame), description).toBe(0);
        expect(readCopies(await mesh.peers.get('b')!.readSent('c'), frame), description).toBe(1);
        expect(subscriber.readRoomAdmission(frame, 'b'), description).toEqual({ kind: 'pending', reason: 'Awaiting room session authority' });
        expect(readCopies(subscriber.delivered, frame), description).toBe(0);
    });

    it('once the origin and the subscriber accept the next layout over the open edge `a`-`c`, the live frame reaches the subscriber', async () => {
        const mesh = await closeRelayEdges(createRelayChainMesh([AFTER_LEAVE]));
        const afterLeave = acceptLeaveAtOriginAndSubscriber(mesh);
        for (const sessionId of ['a', 'c']) {
            acceptMeshLayout({ ...mesh, snapshot: afterLeave }, sessionId, toPromotedLayout(AFTER_LEAVE));
        }
        const frame = createLiveFrame('next-layout');

        const sent = await enqueueAndDrain(mesh.origin.manager, frame);
        await exchangeUntilQuiet(mesh);

        expect(readCopies(mesh.peers.get('c')!.delivered, frame), describeFrame(mesh, frame, sent)).toBe(1);
    });
});

/** What one live frame sent by the origin did: the copies each edge carried, and how often the subscriber delivered it. */
interface LiveFrameCarriage {
    readonly description: string;
    readonly originToRelay: number;
    readonly originToSubscriber: number;
    readonly relayToSubscriber: number;
    readonly deliveredAtSubscriber: number;
}

async function sendLiveFrame(mesh: LayoutMesh, resourceId: string): Promise<LiveFrameCarriage> {
    const frame = createLiveFrame(resourceId);
    const sent = await enqueueAndDrain(mesh.origin.manager, frame);
    await exchangeUntilQuiet(mesh);
    return {
        description: describeFrame(mesh, frame, sent),
        originToRelay: readCopies(mesh.origin.channels.b!.sent, frame),
        originToSubscriber: readCopies(mesh.origin.channels.c!.sent, frame),
        relayToSubscriber: readCopies(await mesh.peers.get('b')!.readSent('c'), frame),
        deliveredAtSubscriber: readCopies(mesh.peers.get('c')!.delivered, frame)
    };
}

/** `b` asks to drain: every session takes the snapshot that marks it draining, still on the relay chain. */
function drainRelay(relayChain: LayoutMesh): LayoutMesh {
    const draining = toOriginSnapshotWhileDraining(relayChain.snapshot, 'b');
    const mesh = { ...relayChain, snapshot: draining };
    mesh.origin.groups.accept('room', draining);
    for (const sessionId of ['b', 'c']) {
        mesh.peers.get(sessionId)!.acceptSnapshot(draining);
    }
    return mesh;
}

/**
 * The server promotes the layout without `b`: `a` and `c` take it, and `b`, which it does not name, takes only the
 * snapshot naming it accepted, through the browser's snapshot sync.
 */
function promoteLayoutWithoutRelay(mesh: LayoutMesh): void {
    for (const sessionId of ['a', 'c']) {
        acceptMeshLayout(mesh, sessionId, toPromotedLayout(AFTER_LEAVE));
    }
    mesh.peers.get('b')!.acceptSnapshotBeforeLayout(toAcceptedLayout(mesh.snapshot, toPromotedLayout(AFTER_LEAVE), 'b').snapshot);
}

/**
 * The relay `b` drains before it leaves (O1): every session sees it draining, the server promotes the layout without it,
 * and `b`, which that layout does not name, sees the promotion only as its snapshot's accepted layout identity. It keeps
 * relaying over the layout it holds until it leaves, and the origin forwards over the replaced layout for the first
 * half of the overlap.
 */
describe('a live frame across a relay\'s drain', () => {
    useFakeClock();

    const forwardingMs = computeReplacedLayoutForwardingMs(SERVED_REPLACED_LAYOUT_OVERLAP_MS);

    it('reaches the subscriber once at each step of the drain, and only over the new edge once the forwarding half ends', async () => {
        const mesh = drainRelay(createRelayChainMesh([AFTER_LEAVE]));

        const beforePromotion = await sendLiveFrame(mesh, 'draining-before-promotion');
        promoteLayoutWithoutRelay(mesh);
        const atPromotion = await sendLiveFrame(mesh, 'draining-at-promotion');
        await vi.advanceTimersByTimeAsync(forwardingMs - 1_000);
        const insideForwardingHalf = await sendLiveFrame(mesh, 'draining-inside-forwarding-half');
        await vi.advanceTimersByTimeAsync(1_000);
        const afterForwardingHalf = await sendLiveFrame(mesh, 'draining-after-forwarding-half');

        expect(beforePromotion, beforePromotion.description).toMatchObject({
            originToRelay: 1,
            originToSubscriber: 0,
            relayToSubscriber: 1,
            deliveredAtSubscriber: 1
        });
        // The origin reaches `c` itself over the open edge and marks it visited, so the relay owns no copy to it.
        for (const carriage of [atPromotion, insideForwardingHalf]) {
            expect(carriage, carriage.description).toMatchObject({ originToRelay: 1, originToSubscriber: 1, deliveredAtSubscriber: 1 });
        }
        expect(afterForwardingHalf, afterForwardingHalf.description).toMatchObject({
            originToRelay: 0,
            originToSubscriber: 1,
            relayToSubscriber: 0,
            deliveredAtSubscriber: 1
        });
    });

    // The edge the new layout adds is still dialling when the origin promotes it, so the replaced layout through the
    // draining relay is the only route to `c` until it opens: the relay must still route over the layout that names `c`.
    // The origin cannot tell that `c` has the frame, so it sends its own copy too once the edge opens; `c` drops it.
    it('reaches the subscriber through the draining relay while the new edge is still dialling', async () => {
        const mesh = drainRelay(createRelayChainMesh([AFTER_LEAVE]));
        mesh.origin.ready.peerIds = ['b'];
        promoteLayoutWithoutRelay(mesh);

        const whileDialling = await sendLiveFrame(mesh, 'draining-while-dialling');
        mesh.origin.ready.peerIds = ['b', 'c'];
        await vi.advanceTimersByTimeAsync(LATE_COPIES_LEFT_MS);
        await exchangeUntilQuiet(mesh);
        const onceOpen = await sendLiveFrame(mesh, 'draining-once-open');
        const subscriber = mesh.peers.get('c')!;

        expect(whileDialling, whileDialling.description).toMatchObject({
            originToRelay: 1,
            originToSubscriber: 0,
            relayToSubscriber: 1,
            deliveredAtSubscriber: 1
        });
        expect(onceOpen, onceOpen.description).toMatchObject({ originToSubscriber: 1, deliveredAtSubscriber: 1 });
        expect(mesh.origin.channels.c!.sent.map((copy) => copy.route.resourceId))
            .toEqual(['draining-while-dialling', 'draining-once-open']);
        expect(subscriber.delivered.map((copy) => copy.route.resourceId))
            .toEqual(['draining-while-dialling', 'draining-once-open']);
    });
});
