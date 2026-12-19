import { describe, expect, it, vi } from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import type { ALAckAlgo } from '@shared/al-contracts/al-policy.ts';
import { isALDeliveryAdmissionFallbackVerdict } from '@shared/alm/delivery/resolve-al-delivery-fallback-trigger.ts';
import type { OverlayInfo } from '@shared/api/api-config.ts';

import { toAcceptedLayout, toPromotedLayout, type RoomLayout, type SessionNextHops } from './rtc-layout-mesh-fixture.ts';
import {
    acknowledgeAtOrigin,
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    useFakeClock,
    type RtcOriginOverlayFixture
} from './rtc-origin-overlay-fixture.ts';

import { ROOM_PUBLICATION_CRYPTO } from '../signature/publication-crypto-fixtures.ts';

/**
 * The ruling of 2026-12-19 (F1): over a layout whose adjacency does not place every frozen recipient, only in-audience
 * direct neighbours get a copy; a layout without an adjacency keeps sending to every direct neighbour.
 */
type Receipt = 'receiver' | 'hop' | 'none';

/** No adjacency at all: only fixtures route over one. */
const WITHOUT_ADJACENCY: OverlayInfo['nextHopsBySessionId'] = undefined;

/** The origin's direct edges to `b` and `c`, which place neither `d` nor an edge toward it. */
const NOT_PLACING_D: SessionNextHops = { a: ['b', 'c'], b: ['a'], c: ['a'] };

/** The layout names `d` with no edges, which places it nowhere. */
const D_WITHOUT_EDGES: SessionNextHops = { a: ['b', 'c'], b: ['a'], c: ['a'], d: [] };

/** `d` below `b`; `c` a direct leaf. */
const D_BELOW_B: SessionNextHops = { a: ['b', 'c'], b: ['a', 'd'], c: ['a'], d: ['b'] };

/** `d` below `c`; `b` a direct leaf. */
const D_BELOW_C: SessionNextHops = { a: ['b', 'c'], b: ['a'], c: ['a', 'd'], d: ['c'] };

/** Past the hold's next dequeue, and well before the first receipt retry. */
const HOLD_DEQUEUE_MS = 100;

/** Past the first receipt retry (2.5 s) and well inside the send's 30 s deadline. */
const AFTER_FIRST_RETRY_MS = 3_000;

const RECEIPTS: readonly Receipt[] = ['receiver', 'hop', 'none'];

describe('the RTC origin\'s first send of a frozen room send its layout cannot route', () => {
    useFakeClock();

    it.each(RECEIPTS)(
        'over a layout that does not place d, sends a %s send frozen to b and to d to b alone, and nothing to c',
        async (ack) => {
            const origin = createOrigin(NOT_PLACING_D);

            const frame = await sendAdmitted(origin, { listed: ['b', 'd'], ack });

            expect(resolveALFrozenMulticastAudience(frame.targets)?.recipientPeerIds).toEqual(['b', 'd']);
            expect(readCopies(origin, 'b', frame)).toBe(1);
            expect(readCopies(origin, 'c', frame)).toBe(0);
        }
    );

    it.each(['receiver', 'none'] as const)(
        'over a layout that does not place d, holds a persisted %s send frozen to d alone, then sends it through b once a layout puts d below b, and never to c',
        async (ack) => {
            const origin = createOrigin(NOT_PLACING_D);

            const frame = await sendAdmitted(origin, { listed: ['d'], ack, durability: 'local-outbox' });
            await vi.advanceTimersByTimeAsync(AFTER_FIRST_RETRY_MS);

            expect(readCopies(origin, 'b', frame)).toBe(0);
            expect(readCopies(origin, 'c', frame)).toBe(0);

            acceptLayout(origin, D_BELOW_B);
            await vi.advanceTimersByTimeAsync(AFTER_FIRST_RETRY_MS);

            expect(readCopies(origin, 'b', frame)).toBeGreaterThan(0);
            expect(readCopies(origin, 'c', frame)).toBe(0);
        }
    );

    // Only a send its layout routes to no neighbour waits; one with a placed recipient goes out at once.
    it('over a layout that does not place d, sends a persisted receiver send frozen to b and to d to b at once, and nothing to c', async () => {
        const origin = createOrigin(NOT_PLACING_D);

        const frame = await sendAdmitted(origin, { listed: ['b', 'd'], ack: 'receiver', durability: 'local-outbox' });

        expect(readCopies(origin, 'b', frame)).toBe(1);
        expect(readCopies(origin, 'c', frame)).toBe(0);
    });

    it('keeps holding a persisted send frozen to d alone at each dequeue over a newer layout that still does not place d, and sends it through b once one puts d below b', async () => {
        const origin = createOrigin(NOT_PLACING_D);
        const frame = await sendAdmitted(origin, { listed: ['d'], ack: 'receiver', durability: 'local-outbox' });

        const newerLayoutAtMs = Date.now();
        acceptLayout(origin, NOT_PLACING_D, 2);
        await vi.advanceTimersByTimeAsync(AFTER_FIRST_RETRY_MS);
        const whileUnplaced = { b: readCopies(origin, 'b', frame), c: readCopies(origin, 'c', frame) };
        const dequeues = readDequeueOutcomes(origin, newerLayoutAtMs);
        acceptLayout(origin, D_BELOW_B, 3);
        // The hold's own dequeue sends at about 50 ms; a receipt retry, which would also send, waits 2.5 s.
        await vi.advanceTimersByTimeAsync(HOLD_DEQUEUE_MS);

        // Read from the lane's own statement of each dequeue: a dequeue that planned the send `no-route` reads `retry`.
        expect(dequeues.length).toBeGreaterThan(0);
        expect(new Set(dequeues)).toEqual(new Set(['not-ready: RTC accepted layout routes no ready neighbour toward a frozen recipient']));
        expect(whileUnplaced).toEqual({ b: 0, c: 0 });
        expect(readCopies(origin, 'b', frame)).toBeGreaterThan(0);
        expect(readCopies(origin, 'c', frame)).toBe(0);
    });

    it('over a layout whose row for d has no edges, sends a volatile none send frozen to d alone to no neighbour', async () => {
        const origin = createOrigin(D_WITHOUT_EDGES);

        const result = await origin.manager.enqueueLegIfAbsent(createRoomSend({ listed: ['d'], ack: 'none' }), 'hold');
        await vi.advanceTimersByTimeAsync(0);

        expect(readCopies(origin, 'b', result.message)).toBe(0);
        expect(readCopies(origin, 'c', result.message)).toBe(0);
    });

    it('over a layout whose row for d has no edges, holds a persisted receiver send frozen to d alone, then sends it through b once a layout puts d below b', async () => {
        const origin = createOrigin(D_WITHOUT_EDGES);

        const frame = await sendAdmitted(origin, { listed: ['d'], ack: 'receiver', durability: 'local-outbox' });
        const whileEdgeless = { b: readCopies(origin, 'b', frame), c: readCopies(origin, 'c', frame) };
        acceptLayout(origin, D_BELOW_B);
        await vi.advanceTimersByTimeAsync(AFTER_FIRST_RETRY_MS);

        expect(whileEdgeless).toEqual({ b: 0, c: 0 });
        expect(readCopies(origin, 'b', frame)).toBeGreaterThan(0);
        expect(readCopies(origin, 'c', frame)).toBe(0);
    });

    // A volatile send has no carrier-gap hold to wait in: it ends as a send in a carrier gap does.
    it.each(['receiver', 'none'] as const)(
        'over a layout that does not place d, finds no route for a volatile %s send frozen to d alone and sends it to no neighbour',
        async (ack) => {
            const origin = createOrigin(NOT_PLACING_D);

            const result = await origin.manager.enqueueLegIfAbsent(createRoomSend({ listed: ['d'], ack }), 'hold');
            await vi.advanceTimersByTimeAsync(AFTER_FIRST_RETRY_MS);

            expect(result.verdict).toMatchObject({ kind: 'unroutable', reason: 'no-route' });
            expect(readCopies(origin, 'b', result.message)).toBe(0);
            expect(readCopies(origin, 'c', result.message)).toBe(0);
        }
    );

    it.each(['local-outbox', 'volatile'] as const)(
        'over a layout that does not place d, hands a %s send frozen to d alone over to the fallback carrier on a leg that has one',
        async (durability) => {
            const origin = createOrigin(NOT_PLACING_D);

            const result = await origin.manager.enqueueLegIfAbsent(
                createRoomSend({ listed: ['d'], ack: 'receiver', durability }),
                'hand-over'
            );
            await vi.advanceTimersByTimeAsync(0);

            expect(result.verdict).toMatchObject({ kind: 'unroutable', reason: 'no-route' });
            expect(isALDeliveryAdmissionFallbackVerdict(result.verdict)).toBe(true);
            expect(readCopies(origin, 'b', result.message)).toBe(0);
            expect(readCopies(origin, 'c', result.message)).toBe(0);
        }
    );

    it('over a layout that does not place d, serves the held recipient d of a receiver send frozen to b and to d through c once a layout puts d below c', async () => {
        const origin = createOrigin(NOT_PLACING_D);
        const frame = await sendAdmitted(origin, { listed: ['b', 'd'], ack: 'receiver' });
        const sentToCBefore = readCopies(origin, 'c', frame);
        // b answers at once, so no retry of b's own copy stands in for the copy d is owed.
        await acknowledgeLeaf(origin, frame, 'b');

        acceptLayout(origin, D_BELOW_C);
        await vi.advanceTimersByTimeAsync(AFTER_FIRST_RETRY_MS);

        expect(sentToCBefore).toBe(0);
        expect(readCopies(origin, 'c', frame)).toBeGreaterThan(0);
    });

    // Ruled 2026-12-19: a waiting recipient may miss a send no receipt retries; nothing holds a copy for it.
    it.each(['hop', 'none'] as const)(
        'over a layout that does not place d, leaves the held recipient d of a %s send frozen to b and to d unserved once a layout puts d below c',
        async (ack) => {
            const origin = createOrigin(NOT_PLACING_D);
            const frame = await sendAdmitted(origin, { listed: ['b', 'd'], ack });
            if (ack === 'hop') {
                await acknowledgeLeaf(origin, frame, 'b');
            }

            acceptLayout(origin, D_BELOW_C);
            await vi.advanceTimersByTimeAsync(AFTER_FIRST_RETRY_MS);

            expect(readCopies(origin, 'c', frame)).toBe(0);
        }
    );

    // Only an adjacency can show that a recipient is unplaced: without one, a send with no neighbour finds no route.
    it('over a layout without an adjacency and with no direct neighbour, finds no route for a persisted send frozen to d alone rather than holding it', async () => {
        const origin = createRtcOriginOverlayFixture({
            snapshot: createOriginSnapshot(['a', 'b', 'c', 'd'], 4),
            nextHopPeerIds: [],
            nextHopsBySessionId: WITHOUT_ADJACENCY
        });

        const result = await origin.manager.enqueueLegIfAbsent(
            createRoomSend({ listed: ['d'], ack: 'receiver', durability: 'local-outbox' }),
            'hold'
        );
        await vi.advanceTimersByTimeAsync(0);

        expect(result.verdict).toMatchObject({ kind: 'unroutable', reason: 'no-route' });
    });

    it.each(RECEIPTS)(
        'over a layout without an adjacency, still sends a %s send frozen to b and to d to every direct neighbour',
        async (ack) => {
            const origin = createOrigin(WITHOUT_ADJACENCY);

            const frame = await sendAdmitted(origin, { listed: ['b', 'd'], ack });

            expect(readCopies(origin, 'b', frame)).toBe(1);
            expect(readCopies(origin, 'c', frame)).toBe(1);
        }
    );

    it.each(['receiver', 'none'] as const)(
        'over a layout without an adjacency, still sends a %s send frozen to d alone to every direct neighbour',
        async (ack) => {
            const origin = createOrigin(WITHOUT_ADJACENCY);

            const frame = await sendAdmitted(origin, { listed: ['d'], ack });

            expect(readCopies(origin, 'b', frame)).toBe(1);
            expect(readCopies(origin, 'c', frame)).toBe(1);
        }
    );

    it.each([['without an adjacency', WITHOUT_ADJACENCY], ['that does not place d', NOT_PLACING_D]] as const)(
        'over a layout %s, still sends an unrestricted room send to every direct neighbour, each in its audience',
        async (_name, nextHopsBySessionId) => {
            const origin = createOrigin(nextHopsBySessionId);

            const frame = await sendAdmitted(origin, { listed: undefined, ack: 'receiver' });

            expect(resolveALFrozenMulticastAudience(frame.targets)?.recipientPeerIds).toEqual(['b', 'c', 'd']);
            expect(readCopies(origin, 'b', frame)).toBe(1);
            expect(readCopies(origin, 'c', frame)).toBe(1);
        }
    );
});

interface FrozenSendInput {
    /** The room send's recipient list; `undefined`: the whole room. */
    readonly listed: readonly string[] | undefined;
    readonly ack: Receipt;
    /** The send's store; absent, the default volatile one. */
    readonly durability?: 'local-outbox' | 'volatile';
}

/** The origin `a` of a room of `a` to `d`, with ready edges to `b` and `c` and the layout `nextHopsBySessionId`. */
function createOrigin(nextHopsBySessionId: OverlayInfo['nextHopsBySessionId']): RtcOriginOverlayFixture {
    return createRtcOriginOverlayFixture({
        snapshot: createOriginSnapshot(['a', 'b', 'c', 'd'], 4),
        nextHopPeerIds: ['b', 'c'],
        nextHopsBySessionId
    });
}

/** Accepts `tree` at the origin; absent a version, as the fixture's one promotion past the initial layout. */
function acceptLayout(origin: RtcOriginOverlayFixture, tree: SessionNextHops, version?: number): void {
    const layout: RoomLayout = version === undefined ? toPromotedLayout(tree) : { tree, version };
    const accepted = toAcceptedLayout(createOriginSnapshot(['a', 'b', 'c', 'd'], 4), layout, 'a');
    origin.groups.accept('room', accepted.snapshot);
    origin.acceptOverlay(accepted.overlay);
}

/** Sends one at-least-once room send and answers the frozen message the origin admitted. */
async function sendAdmitted(origin: RtcOriginOverlayFixture, input: FrozenSendInput): Promise<ALMessage> {
    const admitted = await origin.manager.enqueueLegIfAbsent(createRoomSend(input), 'hold');
    await vi.advanceTimersByTimeAsync(0);
    expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
    return admitted.message;
}

function createRoomSend(input: FrozenSendInput): ALMessage {
    const frame = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'chat', resourceId: 'unplaced', contextId: ORIGIN_ROOM.groupId },
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: { text: 'unplaced' },
        options: {
            ack: input.ack === 'none' ? 'none' : 'all-logical-recipients',
            reliability: 'at-least-once',
            ttlMs: 30_000,
            traceId: 'trace-unplaced',
            groupRef: ORIGIN_ROOM,
            recipientPeerIds: input.listed,
            qos: input.durability === undefined ? undefined : { durability: { algo: input.durability } }
        }
    });
    return input.ack === 'hop' ? { ...frame, qos: { ...frame.qos, ack: { algo: input.ack satisfies ALAckAlgo } } } : frame;
}

/** How each dequeue of the origin's durable lane since `sinceMs` ended, as its work drain states it. */
function readDequeueOutcomes(origin: RtcOriginOverlayFixture, sinceMs: number): readonly string[] {
    return origin.diagnostics.flatMap((event) => event.kind === 'effect-drain' ? event.claims : [])
        .filter((claim) => claim.payloadKind === 'dequeue-message' && claim.startedAtMs >= sinceMs)
        .map((claim) => `${claim.outcome}: ${claim.thrownMessage}`);
}

function readCopies(origin: RtcOriginOverlayFixture, peerId: string, message: ALMessage): number {
    return origin.channels[peerId]!.sent.filter((copy) => copy.id.msgId === message.id.msgId).length;
}

async function acknowledgeLeaf(origin: RtcOriginOverlayFixture, message: ALMessage, fromPeerId: string): Promise<void> {
    await acknowledgeAtOrigin(origin.manager, {
        msgId: message.id.msgId,
        fromPeerId,
        logicalRecipientPeerId: fromPeerId,
        status: 'subtree-complete',
        key: ROOM_PUBLICATION_CRYPTO
    });
}
