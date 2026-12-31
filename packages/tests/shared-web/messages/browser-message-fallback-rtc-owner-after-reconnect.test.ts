import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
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

describe('a stored command with a WS fallback, over the real RTC owner', () => {
    it.each([{ connections: 1 }, { connections: 2 }])(
        'goes to WS once when its neighbour\'s link stays closed, with $connections connection(s)',
        async ({ connections }) => {
            const page = await openPage();
            const handle = await page.send();

            for (let connection = 1; connection < connections; connection += 1) {
                await page.reconnect();
            }
            page.owner().ready.peerIds = [];
            await advance(20_000);

            expect(page.wsMsgIds).toEqual([handle.msgId]);
            expect(handle.lifecycle().evidence.carrierFallback).toMatchObject({ from: 'rtc', to: 'ws' });
            expect(page.owner().channels.b!.sent.length).toBeLessThanOrEqual(1);
        }
    );

    it('stays off WS when its receipt ran out before the reconnect and its hand-over still waited: a stated limit', async () => {
        const page = await openPage();
        const first = await page.send('track');
        const release = page.holdRtcAdmissions();
        // Its admission holds the track.
        void page.offer('track');
        await vi.waitFor(async () => {
            await advance(100);
            expect(page.owner().settlements).toContainEqual(
                expect.objectContaining({ kind: 'receipt-exhausted', msgId: first.msgId })
            );
        }, { timeout: 5_000 });

        await page.reconnect();
        release();
        await advance(60_000);

        expect(page.wsMsgIds).toEqual([]);
        expect(first.lifecycle().state).toBe('expired');
    });
});

interface Page {
    /** Every WS admission's msgId, in order. */
    readonly wsMsgIds: readonly string[];
    /** The RTC owner of the current connection. */
    owner(): RtcOriginOverlayFixture;
    offer(orderingKey?: string): Promise<RallarMessageHandle>;
    /** Offers a command and waits until its first copy left over RTC. */
    send(orderingKey?: string): Promise<RallarMessageHandle>;
    /** Holds every RTC admission given from now until the returned release runs. */
    holdRtcAdmissions(): () => void;
    /** The connection ends, and the page connects again over the same storage while its neighbour is not there yet. */
    reconnect(): Promise<void>;
}

/** A connected page of the product facade over the real RTC owner, one per connection, and one storage. */
async function openPage(): Promise<Page> {
    const wsMsgIds: string[] = [];
    const { backend } = createVolatileALOutboundMemory({ nowMs: Date.now, workNowMs: Date.now }, undefined);
    let admissionHold = Promise.resolve();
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
            holdsResumedFallbacks: true,
            onSettlement: (settlement) => mocks.deliverySettlements?.rtc(settlement)
        });
        const admitOnWs = async (message: ALMessage) => {
            wsMsgIds.push(message.id.msgId);
            return toQueuedMessageAdmission(message);
        };
        mocks.apiMiddleware = createDefaultApiMiddlewareTestDouble({
            session: { clientId: 'a', sessionId: 'a', expiresAtEpochMs: Date.now() + 3_600_000 },
            middleware: {
                rtcRxStreamer: {
                    // The owner fixture names the room's layout itself, so the send names none.
                    enqueueOutboxIfAbsent: async ({ forwarding: _named, ...message }, carrierGap) => {
                        await admissionHold;
                        return await owner.manager.enqueueLegIfAbsent(message, carrierGap);
                    },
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
    const channel = facade.messages.room<{ readonly order: number; }>({
        topicId: 'app.order',
        typeId: 'app.order.v1',
        purpose: 'command',
        access: 'members',
        durability: 'local-outbox'
    });
    const page: Page = {
        wsMsgIds,
        owner: () => owner,
        offer: async (orderingKey) =>
            await channel.send({ order: 1 }, {
                roomRef: ORIGIN_ROOM,
                strategy: 'rtc-with-ws-fallback',
                ...(orderingKey === undefined ? {} : { orderingKey })
            }),
        send: async (orderingKey) => {
            const handle = await page.offer(orderingKey);
            // The first copy leaves once the real crypto signed it, which no fake timer drives.
            await vi.waitFor(async () => {
                await advance(100);
                expect(owner.channels.b!.sent).toHaveLength(1);
            });
            return handle;
        },
        holdRtcAdmissions: () => {
            const hold = Promise.withResolvers<void>();
            admissionHold = hold.promise;
            return () => hold.resolve();
        },
        reconnect: async () => {
            await mocks.serverClock!.close(new Error('No good clock answer over the open socket in time.'));
            await advance(500);
            owner = openRtcOwner();
            owner.ready.peerIds = [];
            await facade.connect();
        }
    };
    return page;
}

/** Lets the timers of `durationMs` run, and between them the work of the storage, which no fake timer drives. */
async function advance(durationMs: number): Promise<void> {
    for (let elapsedMs = 0; elapsedMs < durationMs; elapsedMs += 100) {
        await vi.advanceTimersByTimeAsync(100);
        await new Promise<void>((resolve) => setImmediate(resolve));
    }
}
