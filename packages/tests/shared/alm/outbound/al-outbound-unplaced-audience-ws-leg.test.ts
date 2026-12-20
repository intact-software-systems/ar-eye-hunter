import { describe, expect, it, vi } from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { resolveALOrderingPriorSeq } from '@shared/al-contracts/al-runtime.ts';
import { InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { createVolatileALOutboundMemory, createVolatileALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { isALDeliveryAdmissionFallbackVerdict } from '@shared/alm/delivery/resolve-al-delivery-fallback-trigger.ts';
import type { ALOutboundMessageRuntime } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { createInMemoryALAdmissionState } from '@shared/mod.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';

import '../../../setup-browser-indexeddb.ts';
import { toAcceptedLayout, type SessionNextHops } from '../../multicast/rtc-layout-mesh-fixture.ts';
import {
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    type RtcOriginOverlayFixture
} from '../../multicast/rtc-origin-overlay-fixture.ts';
import {
    createOutboundTestRuntimeFor,
    createServerOrderingReport,
    createSharedHeadCarrierStores,
    createWsClientMintingPlanner
} from '../outbound-runtime-test-fixture.ts';

/** The browser session both carriers send for. */
const SESSION_ID = 'a';

/** `d` below `b`; `c` a direct leaf: the layout places every recipient. */
const D_BELOW_B: SessionNextHops = { a: ['b', 'c'], b: ['a', 'd'], c: ['a'], d: ['b'] };

/** The origin's direct edges to `b` and `c`, which place neither `d` nor an edge toward it. */
const NOT_PLACING_D: SessionNextHops = { a: ['b', 'c'], b: ['a'], c: ['a'] };

/**
 * #1207 (D1118, F1): on a leg with a WS fallback, a send whose whole frozen audience the layout leaves unplaced is
 * `unroutable` at its RTC admission, so the WS leg mints its sequence on the shared track as a fresh send. T1 slice 5b
 * (D1119): the server's ordering report of that send, naming a recipient its dequeue dropped, notes it, so the track's
 * next RTC send states that recipient at the last sequence it was really sent.
 */
describe('a send the RTC layout cannot place for any recipient, carried by the WS leg on the shared track', () => {
    it.each([
        { name: 'dropped d', droppedPeerIds: ['d'], expectedPriorOfD: 1 },
        { name: 'sent d', droppedPeerIds: [], expectedPriorOfD: 2 }
    ])('states d, on the track\'s next RTC send, at its last sequence when the dequeue $name', async (input) => {
        const session = createSession();
        const first = await sendOnRtc(session.origin, 'rtc-1', ['b', 'c', 'd'], 1);
        expect(first.ordering?.seq).toBe(1);

        acceptLayout(session.origin, NOT_PLACING_D, 2);
        const unplaced = await session.origin.manager.enqueueLegIfAbsent(createRoomSend('rtc-2', ['d']), 'hand-over');
        expect(unplaced.verdict).toMatchObject({ kind: 'unroutable', reason: 'no-route' });
        expect(isALDeliveryAdmissionFallbackVerdict(unplaced.verdict)).toBe(true);
        const carried = await session.ws.enqueueIfAbsent(unplaced.message);
        expect(carried.verdict.kind, carried.reason).toBe('admitted');
        expect(carried.message.ordering).toMatchObject({ seq: 2, reportAudience: true });
        expect(
            await session.ws.acceptServerControl(createServerOrderingReport(carried.message, ['d'], input.droppedPeerIds))
        ).toEqual({ kind: 'committed' });

        acceptLayout(session.origin, D_BELOW_B, 3);
        const third = await sendOnRtc(session.origin, 'rtc-3', ['b', 'c', 'd'], 2);

        expect(third.ordering?.seq).toBe(3);
        expect(resolveALOrderingPriorSeq(third, 'd')).toBe(input.expectedPriorOfD);
        // b and c, outside 2's audience, were never sent it: each is stated at 1.
        expect([resolveALOrderingPriorSeq(third, 'b'), resolveALOrderingPriorSeq(third, 'c')]).toEqual([1, 1]);
    });
});

interface UnplacedAudienceSession {
    readonly ws: ALOutboundMessageRuntime<ALOutboundTransportMessage>;
    readonly origin: RtcOriginOverlayFixture;
}

/** The WS carrier runtime and the RTC origin of one session over one backend, minting on one head per track. */
function createSession(): UnplacedAudienceSession {
    const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(new InMemoryQueueBox(new Map())), Date.now);
    const stores = createSharedHeadCarrierStores(SESSION_ID, backend);
    const origin = createRtcOriginOverlayFixture({
        snapshot: createOriginSnapshot(['a', 'b', 'c', 'd'], 1),
        nextHopPeerIds: ['b', 'c'],
        nextHopsBySessionId: D_BELOW_B,
        // No overlap: the replaced layout, which places d, stops routing the moment the next one is accepted.
        replacedLayoutOverlapMs: 0,
        stores: stores.rtc
    });
    const ws = createOutboundTestRuntimeFor({
        stores: stores.ws,
        volatileStores: createVolatileALOutboundRuntimeStores(
            { decodePrepared: decodeALOutboundTransportMessage },
            createVolatileALOutboundMemory({}, undefined)
        ),
        decodePreparedMessage: decodeALOutboundTransportMessage,
        planOutgoingMessage: createWsClientMintingPlanner(SESSION_ID),
        sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
    });
    return { ws, origin };
}

function acceptLayout(origin: RtcOriginOverlayFixture, tree: SessionNextHops, version: number): void {
    const accepted = toAcceptedLayout(createOriginSnapshot(['a', 'b', 'c', 'd'], 1), { tree, version }, SESSION_ID);
    origin.groups.accept('room', accepted.snapshot);
    origin.acceptOverlay(accepted.overlay);
}

/** The RTC origin's ordered room send, as the `count`th copy its next hop b captured. */
async function sendOnRtc(
    origin: RtcOriginOverlayFixture,
    name: string,
    recipientPeerIds: readonly string[],
    count: number
): Promise<ALMessage> {
    const admitted = await origin.manager.enqueueLegIfAbsent(createRoomSend(name, recipientPeerIds), 'hand-over');
    expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
    await vi.waitFor(() => expect(origin.channels.b!.sent).toHaveLength(count), { timeout: 4_000 });
    return origin.channels.b!.sent[count - 1]!;
}

/** A persisted, receipted room send of the session on the ordering key `chat`, frozen to `recipientPeerIds`. */
function createRoomSend(name: string, recipientPeerIds: readonly string[]): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: SESSION_ID,
        route: { topicId: 'room.chat', resourceId: name, contextId: ORIGIN_ROOM.groupId },
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: { name },
        options: {
            ack: 'all-logical-recipients',
            reliability: 'at-least-once',
            ttlMs: 30_000,
            groupRef: ORIGIN_ROOM,
            recipientPeerIds,
            ordering: { orderingKey: 'chat' },
            qos: { durability: { algo: 'local-outbox' } }
        }
    });
}
