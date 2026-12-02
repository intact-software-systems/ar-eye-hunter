import {
    BROWSER_DELIVERY_RETENTION,
    createBrowserDeliveryCancel
} from '@shared-web/browser/composition/browser-delivery-composition.ts';
import { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import { BrowserMessageInputValidator } from '@shared-web/browser/messages/browser-message-input-validator.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessageDispatch } from '@shared-web/browser/messages/browser-rallar-message-dispatch.ts';
import { BrowserRallarMessageSender } from '@shared-web/browser/messages/browser-rallar-message-sender.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import { EdgeOrderSendStreams } from '@shared-web/browser/messages/edge-order/edge-order-send-streams.ts';
import { BrowserPublicationStages } from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    newALBroadcastMessage,
    newALMulticastMessage,
    newALPrincipalBroadcastMessage,
    newALUnicastMessage
} from '@shared/al-contracts/al-contract.ts';
import { resolveALDeliveryReceiptAlgo } from '@shared/alm/delivery/resolve-al-delivery-receipt-algo.ts';
import type { ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { vi, type Mock } from 'vitest';
import { NO_RTC_GRANTED_TOPICS } from '../../shared/multicast/rtc-granted-topic-reader-fixtures.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
interface BrowserMessageSenderFixture {
    readonly sender: BrowserRallarMessageSender;
    readonly registry: BrowserRallarDeliveryRegistry;
    readonly sessionDeliveries: BrowserSessionDeliveries;
    readonly middleware: ApiMiddleware;
    readonly connect: Mock<() => Promise<ApiMiddleware>>;
    replaceTransport(): void;
}

/**
 * Without `givenRegistry`, the fixture builds one whose cancel takes the composition's route: the stages, then the
 * carriers. As the composition does, it stops the stages at session end.
 */
export function createBrowserMessageSenderFixture(
    maxPayloadBytes = 64 * 1024,
    givenRegistry?: BrowserRallarDeliveryRegistry,
    middleware = createDefaultApiMiddlewareTestDouble()
): BrowserMessageSenderFixture {
    let activeMiddleware = middleware;
    const publicationStages = new BrowserPublicationStages();
    const registry = givenRegistry ?? new BrowserRallarDeliveryRegistry({
        timers: createDefaultTimers(),
        nowMs: Date.now,
        ...BROWSER_DELIVERY_RETENTION,
        cancel: createBrowserDeliveryCancel({ publicationStages, readMiddleware: () => activeMiddleware })
    });
    const feed = new BrowserDeliverySettlements();
    const sessionDeliveries = new BrowserSessionDeliveries(registry, {
        deliverySettlements: feed,
        readMiddleware: () => activeMiddleware,
        readRtcCaptureReceipt: () => undefined
    }, () => activeMiddleware.session);
    sessionDeliveries.onSessionEnd(() => publicationStages.stopStage());
    sessionDeliveries.beginSession(middleware.session);
    feed.open(sessionDeliveries.observers, { relaySettlement: () => {} });
    const roomRef = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
    const connect = vi.fn<() => Promise<ApiMiddleware>>().mockResolvedValue(middleware);
    const sender = new BrowserRallarMessageSender({
        edgeOrderStreams: new EdgeOrderSendStreams({
            newStreamId: () => crypto.randomUUID(),
            maxStreams: 256,
            acknowledgedSettleMs: 500
        }),
        sessionDeliveries,
        creation: {
            createUnicast: newALUnicastMessage,
            createMulticast: newALMulticastMessage,
            createBroadcast: newALBroadcastMessage,
            createPrincipalBroadcast: newALPrincipalBroadcastMessage,
            newResourceId: crypto.randomUUID.bind(crypto)
        },
        deliveries: registry,
        dispatch: new BrowserRallarMessageDispatch({
            deliveries: registry,
            sessionDeliveries,
            publicationStages,
            readPublicationPermissions: () => undefined,
            grantedTopics: NO_RTC_GRANTED_TOPICS
        }),
        inputValidator: new BrowserMessageInputValidator({ readMaxPayloadBytes: () => maxPayloadBytes }),
        connect,
        requireSession: () => middleware.session,
        resolveDefaultRoom: () => roomRef,
        resolveCurrentRoomRef: () => roomRef,
        toRoomId: (room) => typeof room === 'string' ? room : room?.groupId,
        resolveRoomRef: () => roomRef,
        resolveRoomSendFence: (_room, explicit) => ({ minSnapshotVersion: explicit, rosterVersion: undefined })
    });
    return {
        sender,
        connect,
        registry,
        sessionDeliveries,
        middleware,
        replaceTransport: () => {
            activeMiddleware = createDefaultApiMiddlewareTestDouble();
            feed.close();
            feed.open(sessionDeliveries.observers, { relaySettlement: () => {} });
        }
    };
}

export function toQueuedMessageAdmission(message: ALMessage): ALOutboundEnqueueResult {
    return {
        verdict: { kind: 'admitted', durable: true, queuedAttempts: 1 },
        message,
        entries: [],
        trackedReceiptAlgo: resolveALDeliveryReceiptAlgo(message)
    };
}
