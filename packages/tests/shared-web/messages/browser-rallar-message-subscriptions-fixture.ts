import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessageSubscriptions } from '@shared-web/browser/messages/browser-rallar-message-subscriptions.ts';
import { EDGE_ORDER_RECEIVER_DEFAULT_LIMITS } from '@shared-web/browser/messages/edge-order/edge-order-receiver-limits.ts';
import { EDGE_ORDER_DEFAULT_STREAM_WAITS } from '@shared-web/browser/messages/edge-order/edge-order-stream-waits.ts';
import { BrowserMessageHandOvers } from '@shared-web/browser/messages/tab-inbound/browser-message-hand-overs.ts';
import type { RallarMessageReplySender } from '@shared-web/browser/messages/to-rallar-message.ts';
import type {
    BrowserWebSocketInbox,
    BrowserWebSocketInboxSubscriber
} from '@shared-web/browser/websocket/browser-websocket-inbox.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALInboundRuntimeDiagnosticsEvent } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import { toResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { vi } from 'vitest';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

/** One tab's `rallar.messages` subscriptions over a fake WS inbox and RTC streamer: the real gate, fed by hand. */
export interface SubscriptionsFixture {
    readonly subscriptions: BrowserRallarMessageSubscriptions;
    /** The tab's record the subscriptions keep, which the session's inbound lanes read. */
    readonly handOvers: BrowserMessageHandOvers;
    readonly sendReply: ReturnType<typeof vi.fn<RallarMessageReplySender>>;
    readonly diagnostics: ALInboundRuntimeDiagnosticsEvent[];
    deliver(message: ALMessage): Promise<void>;
    deliverRtc(message: ALMessage): Promise<void>;
    deliverOn(transport: 'ws' | 'rtc', message: ALMessage): Promise<void>;
    /** The session the tab is connected as. */
    readSessionId(): string;
    /** Connects the tab again, as another session. */
    connectAs(sessionId: string): void;
}

export function createSubscriptionsFixture(): SubscriptionsFixture {
    const subscribers = new Map<string, BrowserWebSocketInboxSubscriber>();
    const wsInbox: BrowserWebSocketInbox = {
        subscribe: (subscriber) => {
            subscribers.set(subscriber.id, subscriber);
            return () => subscribers.delete(subscriber.id);
        },
        attach: () => {},
        detach: () => {},
        isAttached: () => true
    };
    const registry = new BrowserRallarDeliveryRegistry({
        timers: createDefaultTimers(),
        nowMs: Date.now,
        retainTerminalMs: 60_000,
        maxEntries: 512,
        cancel: () => {}
    });
    const sendReply = vi.fn<RallarMessageReplySender>(async (request) =>
        await Promise.resolve(registry.open({ message: request, carrier: 'ws', readDeadlineEpochMs: Date.now }))
    );
    const middleware = createDefaultApiMiddlewareTestDouble();
    const connected = { middleware };
    const rtcCallbacks = new Map<string, Parameters<typeof middleware.middleware.rtcRxStreamer.onInboxMessageDo>[1]>();
    vi.mocked(middleware.middleware.rtcRxStreamer.onInboxMessageDo).mockImplementation((typeId, callback) => {
        rtcCallbacks.set(typeId, callback);
        return middleware.middleware.rtcRxStreamer;
    });
    vi.mocked(middleware.middleware.rtcRxStreamer.removeInboxMessageCallback).mockImplementation((typeId) => {
        return rtcCallbacks.delete(typeId);
    });
    const diagnostics: ALInboundRuntimeDiagnosticsEvent[] = [];
    const handOvers = new BrowserMessageHandOvers();
    const subscriptions = new BrowserRallarMessageSubscriptions({
        wsInbox,
        handOvers,
        sendReply,
        readMiddleware: () => connected.middleware,
        readInboundDiagnostics: () => (event) => diagnostics.push(event),
        edgeOrderLimits: EDGE_ORDER_RECEIVER_DEFAULT_LIMITS,
        edgeOrderDefaultWaits: EDGE_ORDER_DEFAULT_STREAM_WAITS,
        timers: createDefaultTimers(),
        nowMonotonicMs: () => performance.now()
    });
    const deliver = async (message: ALMessage): Promise<void> => {
        for (const subscriber of subscribers.values()) {
            await subscriber.onMessage(message);
        }
    };
    const deliverRtc = async (message: ALMessage): Promise<void> => {
        for (const callback of rtcCallbacks.values()) {
            await callback.onMessage(message, toResourceEntry(message.payload.typeId, {}));
        }
    };
    return {
        subscriptions,
        handOvers,
        sendReply,
        diagnostics,
        deliver,
        deliverRtc,
        deliverOn: async (transport, message) => transport === 'ws' ? await deliver(message) : await deliverRtc(message),
        readSessionId: () => connected.middleware.session.sessionId,
        connectAs: (sessionId) => {
            connected.middleware = { ...middleware, session: { ...middleware.session, sessionId } };
        }
    };
}
