import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import {
    createRallarTestFacade,
    getRallarFacadeMocks,
    resetRallarFacadeTestRuntime
} from './rallar-facade-test-runtime.ts';
// After the facade runtime: its mocks must be registered before these load the modules they replace.
import { createDefaultInMemoryALOutboundRuntimeStores, createVolatileALOutboundMemory } from '@shared/alm/al-runtime-stores.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import {
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    type RtcOriginOverlayFixture
} from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { toQueuedMessageAdmission } from './browser-message-sender-fixture.ts';

const mocks = getRallarFacadeMocks();

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    resetRallarFacadeTestRuntime();
});
afterEach(() => {
    vi.useRealTimers();
});

describe('a stored command whose neighbour\'s RTC link stays closed, over the real RTC owner', () => {
    it.each([{ connections: 1 }, { connections: 2 }])('goes to WS once with $connections connection(s)', async ({ connections }) => {
        const wsAdmissions: ALMessage[] = [];
        const { backend } = createVolatileALOutboundMemory({ nowMs: Date.now, workNowMs: Date.now }, undefined);
        const openRtcOwner = (): RtcOriginOverlayFixture => {
            const owner = createRtcOriginOverlayFixture({
                snapshot: createOriginSnapshot(['a', 'b'], 4),
                nextHopPeerIds: ['b'],
                nextHopsBySessionId: { a: ['b'], b: ['a'] },
                stores: createDefaultInMemoryALOutboundRuntimeStores({
                    nowMs: Date.now,
                    canonicalScope: 'browser-session:a',
                    decodePrepared: decodeALOutboundTransportMessage,
                    outboundBackend: backend
                }),
                onSettlement: (settlement) => mocks.deliverySettlements?.rtc(settlement)
            });
            const admitOnWs = async (message: ALMessage) => {
                wsAdmissions.push(message);
                return toQueuedMessageAdmission(message);
            };
            mocks.apiMiddleware = createDefaultApiMiddlewareTestDouble({
                session: { clientId: 'a', sessionId: 'a', expiresAtEpochMs: Date.now() + 3_600_000 },
                middleware: {
                    rtcRxStreamer: {
                        // The owner fixture names the room's layout itself, so the send names none.
                        enqueueOutboxIfAbsent: async ({ forwarding: _named, ...message }, carrierGap) =>
                            await owner.manager.enqueueLegIfAbsent(message, carrierGap),
                        watchResumedFallbacks: async (watch) => await owner.manager.watchResumedFallbacks(watch),
                        handOverOutbox: async (msgId) => await owner.manager.handOver(msgId),
                        dispose: async () => await owner.manager.dispose()
                    },
                    webSocketQueueBox: { enqueueOutboxIfAbsent: admitOnWs, enqueueHandedOverIfAbsent: admitOnWs }
                }
            });
            return owner;
        };
        let owner = openRtcOwner();
        const facade = createRallarTestFacade();
        await facade.connect();
        const handle = await facade.messages.room<{ readonly order: number; }>({
            topicId: 'app.order',
            typeId: 'app.order.v1',
            purpose: 'command',
            access: 'members',
            durability: 'local-outbox'
        }).send({ order: 1 }, { roomRef: ORIGIN_ROOM, strategy: 'rtc-with-ws-fallback' });
        // The first copy leaves once the real crypto signed it, which no fake timer drives.
        await vi.waitFor(async () => {
            await advance(100);
            expect(owner.channels.b!.sent).toHaveLength(1);
        });

        for (let connection = 1; connection < connections; connection += 1) {
            await mocks.serverClock!.close(new Error('No good clock answer over the open socket in time.'));
            await advance(500);
            owner = openRtcOwner();
            owner.ready.peerIds = [];
            await facade.connect();
        }
        owner.ready.peerIds = [];
        await advance(20_000);

        expect(wsAdmissions.map(({ id }) => id.msgId)).toEqual([handle.msgId]);
        expect(handle.lifecycle().evidence.carrierFallback).toMatchObject({ from: 'rtc', to: 'ws' });
        expect(owner.channels.b!.sent.length).toBeLessThanOrEqual(1);
    });
});

/** Lets the timers of `durationMs` run, and between them the work of the storage, which no fake timer drives. */
async function advance(durationMs: number): Promise<void> {
    for (let elapsedMs = 0; elapsedMs < durationMs; elapsedMs += 100) {
        await vi.advanceTimersByTimeAsync(100);
        await new Promise<void>((resolve) => setImmediate(resolve));
    }
}
