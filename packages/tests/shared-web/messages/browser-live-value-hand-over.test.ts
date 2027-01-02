import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessageDispatch } from '@shared-web/browser/messages/browser-rallar-message-dispatch.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import { BrowserPublicationStages } from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createVolatileALOutboundMemory, createVolatileALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

import { createDefaultOutboundTestRuntime } from '../../shared/alm/outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload } from '../../shared/alm/outbound-test-payload.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

const START_MS = Date.parse('2026-01-01T00:00:00Z');
const VALUE_COUNT = 20;

interface Page {
    /** The values WebSocket took, with how long after its send each came there. */
    readonly handedOver: { readonly msgId: string; readonly afterMs: number; }[];
    send(): void;
}

beforeEach(() => {
    vi.useFakeTimers({ now: START_MS });
});

afterEach(() => {
    vi.useRealTimers();
});

describe('a live value with rtc-with-ws-fallback whose RTC channels take nothing', () => {
    it.each([4, 6, 7, 8, 9])('goes to WebSocket after its third attempt, each of %i a second', async (perSecond) => {
        const page = openPage(['b']);

        await sendEach(page, 1_000 / perSecond);

        expect(page.handedOver).toHaveLength(VALUE_COUNT);
        expect(Math.max(...page.handedOver.map(({ afterMs }) => afterMs))).toBeLessThan(110);
    });

    it('goes there at once when three neighbours do not take it', async () => {
        const page = openPage(['b', 'c', 'd']);

        page.send();
        await vi.advanceTimersByTimeAsync(10);

        expect(page.handedOver).toHaveLength(1);
    });
});

async function sendEach(page: Page, everyMs: number): Promise<void> {
    for (let sent = 0; sent < VALUE_COUNT; sent += 1) {
        page.send();
        await vi.advanceTimersByTimeAsync(everyMs);
    }
    await vi.advanceTimersByTimeAsync(1_000);
}

/** The page's own dispatch, registry and RTC outbound runtime; WebSocket takes what it is given. */
function openPage(neighbours: readonly string[]): Page {
    const feed = new BrowserDeliverySettlements();
    const handedOver: Page['handedOver'] = [];
    const engine = new InboxOutboxEngine();
    const runtime = createDefaultOutboundTestRuntime({
        carrier: 'rtc',
        queueEngine: engine,
        volatileStores: createVolatileALOutboundRuntimeStores({ decodePrepared: decodeOutboundTestPayload }, createVolatileALOutboundMemory({})),
        settlements: (settlement) => epoch.settlements.rtc(settlement),
        planOutgoingMessage: (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'volatile',
            supersedenceTracking: { enabled: true, key: 'pose', algo: 'latest-wins' },
            preparedMessages: neighbours.map((hop) => ({ hop, value: msg.id.msgId }))
        }),
        liveValueCarrier: { timers: createDefaultTimers(), toHopPeerId: ({ hop }) => hop! },
        sendPreparedMessage: async () => ({ status: 'not-ready', submissionAttempted: false, retryAfterMs: 50 })
    });
    engine.start();
    const context = createDefaultApiMiddlewareTestDouble({
        middleware: {
            rtcRxStreamer: {
                enqueueOutboxIfAbsent: async (message) => await runtime.enqueueIfAbsent(message),
                handOverOutbox: async (msgId) => await runtime.handOver(msgId)
            },
            webSocketQueueBox: {
                enqueueHandedOverIfAbsent: async (message) => {
                    handedOver.push({ msgId: message.id.msgId, afterMs: Date.now() - message.id.ts });
                    return {
                        verdict: { kind: 'admitted', durable: false, queuedAttempts: 0 },
                        message,
                        entries: [],
                        trackedReceiptAlgo: 'none'
                    };
                }
            }
        }
    });
    const deliveries = new BrowserRallarDeliveryRegistry({
        timers: createDefaultTimers(),
        nowMs: Date.now,
        retainTerminalMs: 60_000,
        maxEntries: 512,
        cancel: () => {}
    });
    const sessionDeliveries = new BrowserSessionDeliveries(deliveries, {
        deliverySettlements: feed,
        readMiddleware: () => context,
        readRtcCaptureReceipt: () => undefined
    }, () => context.session);
    sessionDeliveries.beginSession(context.session);
    const epoch = feed.open(sessionDeliveries.observers, { relaySettlement: () => {} });
    const dispatch = new BrowserRallarMessageDispatch({
        deliveries,
        sessionDeliveries,
        publicationStages: new BrowserPublicationStages(),
        readRoomSessions: () => [],
        readPublicationPermissions: () => undefined
    });
    return {
        handedOver,
        send: () => {
            const message = createValue(context.session.sessionId);
            deliveries.open({ message, carrier: 'rtc', readDeadlineEpochMs: Date.now });
            dispatch.send({
                requestedConfiguration: undefined,
                rtcCapture: { status: 'unavailable', reason: 'absent' },
                context,
                carrier: 'rtc',
                message,
                canFallback: true,
                admittedCopy: false,
                payloadIssues: [],
                access: 'members',
                onStorageUnavailable: 'refuse',
                publication: undefined
            });
        }
    };
}

function createValue(senderId: string): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId,
        route: { topicId: 'room.pose', resourceId: 'x', contextId: 'room-1' },
        groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' },
        typeId: 'position.frame.v1',
        resource: {},
        options: {
            reliability: 'best-effort',
            ack: 'none',
            ttlMs: 2_000,
            qos: { durability: { algo: 'volatile' }, supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'pose' } } }
        }
    });
}
