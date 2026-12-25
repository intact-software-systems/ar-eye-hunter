import { describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createDefaultInMemoryALOutboundRuntimeStores, createVolatileALOutboundMemory } from '@shared/alm/al-runtime-stores.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';

import {
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    useFakeClock,
    type RtcOriginOverlayFixture
} from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { createResumedFixture, type ResumedFixture } from './browser-message-resumed-hand-over-fixture.ts';

/** This page `a` with its neighbours `b`, whose channel is open, and `c`, whose channel is still opening. */
const TREE = { a: ['b', 'c'], b: ['a'], c: ['a'] };
/** Past three holds of a copy to a closed channel, after which the browser hands its message to WS. */
const HANDED_OVER_MS = 12_500;

function createRoomSend(name: string, durability: 'volatile' | 'local-outbox'): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'position', resourceId: name, contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: 'position.frame.v1',
        resource: { name },
        options: { reliability: 'best-effort', ack: 'none', ttlMs: 30_000, qos: { durability: { algo: durability } } }
    });
}

describe('a stored send without a receipt that a reload resumed while a neighbour\'s channel is closed', () => {
    useFakeClock();

    it('holds up no later send to that neighbour once WS took it', async () => {
        const { backend } = createVolatileALOutboundMemory({ nowMs: Date.now, workNowMs: Date.now }, undefined);
        const openPage = (onSettlement?: (settlement: ALDeliverySettlement) => void): RtcOriginOverlayFixture => {
            const page = createRtcOriginOverlayFixture({
                snapshot: createOriginSnapshot(Object.keys(TREE), 4),
                nextHopPeerIds: TREE.a,
                nextHopsBySessionId: TREE,
                stores: createDefaultInMemoryALOutboundRuntimeStores({
                    nowMs: Date.now,
                    canonicalScope: 'browser-session:a',
                    decodePrepared: decodeALOutboundTransportMessage,
                    outboundBackend: backend
                }),
                onSettlement
            });
            page.ready.peerIds = ['b'];
            return page;
        };
        const before = openPage();
        await before.manager.enqueueLegIfAbsent(createRoomSend('resumed', 'local-outbox'), 'hand-over');
        await vi.advanceTimersByTimeAsync(500);
        await before.manager.dispose();

        const resumed: ResumedFixture = createResumedFixture({
            watchResumedFallbacks: async (watch) => await after.manager.watchResumedFallbacks(watch),
            handOverOutbox: async (msgId) => await after.manager.handOver(msgId)
        });
        const after = openPage((settlement) => resumed.settle(settlement));
        await resumed.dispatch.watchResumedLegs(resumed.context);
        await vi.advanceTimersByTimeAsync(HANDED_OVER_MS);
        after.ready.peerIds = ['b', 'c'];
        await after.manager.enqueueLegIfAbsent(createRoomSend('later', 'volatile'), 'hand-over');
        await vi.advanceTimersByTimeAsync(200);

        expect(resumed.handedOver).toHaveLength(1);
        expect(after.channels.c!.sent.map((message) => message.route.resourceId)).toEqual(['later']);
    });
});
