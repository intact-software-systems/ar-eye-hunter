import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessageSubscriptions } from '@shared-web/browser/messages/browser-rallar-message-subscriptions.ts';
import { EDGE_ORDER_RECEIVER_DEFAULT_LIMITS } from '@shared-web/browser/messages/edge-order/edge-order-receiver-limits.ts';
import { EDGE_ORDER_DEFAULT_STREAM_WAITS } from '@shared-web/browser/messages/edge-order/edge-order-stream-waits.ts';
import type { RallarMessage } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import { BROWSER_MESSAGE_HAND_OVERS_MAX_MESSAGES, BrowserMessageHandOvers } from '@shared-web/browser/messages/tab-inbound/browser-message-hand-overs.ts';
import type { RallarMessageReplySender } from '@shared-web/browser/messages/to-rallar-message.ts';
import { createRallarFacade } from '@shared-web/browser/rallar.ts';
import type {
    BrowserWebSocketInbox,
    BrowserWebSocketInboxSubscriber
} from '@shared-web/browser/websocket/browser-websocket-inbox.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALInboundRuntimeDiagnosticsEvent } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import { toResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

describe('browser Rallar message subscriptions', () => {
    it('cleans subscription scopes once and immediately cleans late additions', () => {
        const calls: string[] = [];
        const subscriptions = createRallarFacade().subscriptions();
        subscriptions.add(() => calls.push('first'));
        subscriptions.add(undefined);
        subscriptions.add(() => calls.push('second'));

        expect(subscriptions.size()).toBe(2);
        subscriptions.unsubscribe();
        subscriptions.unsubscribe();
        subscriptions.add(() => calls.push('late'));

        expect(calls).toEqual(['first', 'second', 'late']);
        expect(subscriptions.size()).toBe(0);
    });

    it('allows RTC subscriptions to use topic and type selectors', () => {
        const facade = createRallarFacade();

        const unsubscribe = facade.messages.rtc.onMessage(
            { topicId: 'room.chat', typeId: 'chat.message.v1' },
            vi.fn()
        );

        expect(unsubscribe).toEqual(expect.any(Function));
        unsubscribe();
    });

    it('accepts an RTC string selector as canonical typeId shorthand', () => {
        const facade = createRallarFacade();

        const unsubscribe = facade.messages.rtc.onMessage(
            'chat.message.v1',
            vi.fn()
        );

        expect(unsubscribe).toEqual(expect.any(Function));
        unsubscribe();
    });

    it('rejects RTC topic-only subscriptions because the low-level callback is type keyed', () => {
        const facade = createRallarFacade();

        expect(() => facade.messages.rtc.onMessage({ topicId: 'room.chat' }, vi.fn())).toThrow('RTC message subscriptions require a typeId.');
    });

    it('allows WS topic-only subscriptions', () => {
        const facade = createRallarFacade();

        const unsubscribe = facade.messages.ws.onMessage(
            { topicId: 'room.chat' },
            vi.fn()
        );

        expect(unsubscribe).toEqual(expect.any(Function));
        unsubscribe();
    });

    it.each(['ws', 'rtc'] as const)('preserves renewed %s delivery after stale selector cleanup', async (transport) => {
        const fixture = createSubscriptionsFixture();
        const received: string[] = [];
        const listener = (message: RallarMessage): void => {
            received.push(message.raw.id.msgId);
        };
        const stale = fixture.subscriptions.subscribe(transport, 'app.ask.v1', listener);
        stale();
        const current = fixture.subscriptions.subscribe(transport, 'app.ask.v1', listener);
        stale();
        const message = toWsMessage('renewed', undefined);
        if (transport === 'ws') {
            await fixture.deliver(message);
        }
        else {
            await fixture.deliverRtc(message);
        }
        expect(received).toEqual(['renewed']);
        current();
    });

    it.each(['ws', 'rtc'] as const)('fences renewed %s listeners within a retained selector', async (transport) => {
        const fixture = createSubscriptionsFixture();
        const received: string[] = [];
        const listener = (message: RallarMessage): void => {
            received.push(message.raw.id.msgId);
        };
        const retained = fixture.subscriptions.subscribe(transport, 'app.ask.v1', () => {});
        const stale = fixture.subscriptions.subscribe(transport, 'app.ask.v1', listener);
        stale();
        const current = fixture.subscriptions.subscribe(transport, 'app.ask.v1', listener);
        stale();
        const message = toWsMessage('renewed', undefined);
        if (transport === 'ws') {
            await fixture.deliver(message);
        }
        else {
            await fixture.deliverRtc(message);
        }
        expect(received).toEqual(['renewed']);
        current();
        retained();
    });

    it('delivers a WS message with a reply that sends through the messaging reply path', async () => {
        const fixture = createSubscriptionsFixture();
        const received: RallarMessage<{ text: string; }>[] = [];
        fixture.subscriptions.subscribe<{ text: string; }>('ws', 'app.ask.v1', (message) => {
            received.push(message);
        });
        const request = toWsMessage('request-1', undefined);

        await fixture.deliver(request);
        await received[0].reply({ answer: 42 }, { ttlMs: 5_000 });

        expect(received.map((message) => message.payload)).toEqual([{ text: 'hello' }]);
        expect(fixture.sendReply).toHaveBeenCalledWith(request, { answer: 42 }, { ttlMs: 5_000 });
    });

    it('never hands a reply to a WS subscriber of its type: the reply inbox owns it', async () => {
        const fixture = createSubscriptionsFixture();
        const received: string[] = [];
        fixture.subscriptions.subscribe('ws', 'app.ask.v1', (message) => {
            received.push(message.raw.id.msgId);
        });

        await fixture.deliver(toWsMessage('reply-1', 'request-1'));
        await fixture.deliver(toWsMessage('message-2', undefined));

        expect(received).toEqual(['message-2']);
        expect(fixture.diagnostics).toEqual([]);
    });

    it('drops a reply that arrives over RTC with a payload-free diagnostic, since replies travel over WS', async () => {
        const fixture = createSubscriptionsFixture();
        const received: string[] = [];
        fixture.subscriptions.subscribe('rtc', 'app.ask.v1', (message) => {
            received.push(message.raw.id.msgId);
        });

        await fixture.deliverRtc(toWsMessage('reply-1', 'request-1'));

        expect(received).toEqual([]);
        expect(fixture.diagnostics).toEqual([{
            kind: 'reply-late',
            msgId: 'reply-1',
            replyToMsgId: 'request-1',
            typeId: 'app.ask.v1',
            senderId: 'peer-1',
            carrier: 'rtc',
            cause: 'unobserved',
            traceId: 'trace-browser-rallar-message-subscriptions',
            corrId: 'request-1'
        }]);
    });
});

// The inbound runtime hands a message over again after its handler returned: a retry the delivery path asks for once
// the carrier closed or a later consumer failed, a completion whose writes were all lost, or a second claim after the
// first one's lease lapsed. Each hand-over below is one the runtime makes; the tab processes each message once.
describe('a tab processing each message it hands its app at most once', () => {
    it.each(['ws', 'rtc'] as const)('does not hand a %s message the path hands again to its listener a second time', async (transport) => {
        const fixture = createSubscriptionsFixture();
        const received: string[] = [];
        fixture.subscriptions.subscribe(transport, 'app.ask.v1', (message) => {
            received.push(message.raw.id.msgId);
        });
        const message = toWsMessage('message-1', undefined);

        await fixture.deliverOn(transport, message);
        await fixture.deliverOn(transport, message);

        expect(received).toEqual(['message-1']);
    });

    it('lets a second hand-over wait for the first, still running, and end with it, never running the listener beside it', async () => {
        const fixture = createSubscriptionsFixture();
        const steps: string[] = [];
        const first = Promise.withResolvers<void>();
        fixture.subscriptions.subscribe('ws', 'app.ask.v1', async () => {
            steps.push('listener started');
            await first.promise;
            steps.push('listener ended');
        });
        const message = toWsMessage('message-1', undefined);

        const firstHandOver = fixture.deliver(message).then(() => steps.push('first hand-over ended'));
        const secondHandOver = fixture.deliver(message).then(() => steps.push('second hand-over ended'));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(steps).toEqual(['listener started']);

        first.resolve();
        await Promise.all([firstHandOver, secondHandOver]);

        expect(steps).toEqual(['listener started', 'listener ended', 'first hand-over ended', 'second hand-over ended']);
    });

    it('hands a message that arrives over WS and again over RTC to its listeners once', async () => {
        const fixture = createSubscriptionsFixture();
        const received: string[] = [];
        fixture.subscriptions.subscribe('ws', 'app.ask.v1', (message) => {
            received.push(`ws ${message.raw.id.msgId}`);
        });
        fixture.subscriptions.subscribe('rtc', 'app.ask.v1', (message) => {
            received.push(`rtc ${message.raw.id.msgId}`);
        });
        const message = toWsMessage('message-1', undefined);

        await fixture.deliver(message);
        await fixture.deliverRtc(message);

        expect(received).toEqual(['ws message-1']);
    });

    it('tries each listener once: a listener that failed is logged, the message counts as notified, and no later copy runs any listener again', async () => {
        const fixture = createSubscriptionsFixture();
        const attempts: string[] = [];
        fixture.subscriptions.subscribe('ws', 'app.ask.v1', () => {
            attempts.push('failing');
            throw new Error('The app failed on this message');
        });
        fixture.subscriptions.subscribe('ws', 'app.ask.v1', async () => {
            attempts.push('succeeding');
            await Promise.reject(new Error('The app rejected this message'));
        });
        fixture.subscriptions.subscribe('ws', 'app.ask.v1', () => {
            attempts.push('sibling');
        });
        const message = toWsMessage('message-1', undefined);
        const reported = vi.spyOn(console, 'error').mockImplementation(() => {});
        onTestFinished(() => reported.mockRestore());

        await fixture.deliver(message);
        await fixture.deliver(message);
        await fixture.deliverRtc(message);

        expect(attempts).toEqual(['failing', 'succeeding', 'sibling']);
        expect(reported).toHaveBeenCalledTimes(2);
    });

    it('ends a second hand-over that waited on a failing first run without running any listener', async () => {
        const fixture = createSubscriptionsFixture();
        const steps: string[] = [];
        const first = Promise.withResolvers<void>();
        fixture.subscriptions.subscribe('ws', 'app.ask.v1', async () => {
            steps.push('listener started');
            await first.promise;
            throw new Error('The app failed on this message');
        });
        const message = toWsMessage('message-1', undefined);
        onTestFinished(vi.spyOn(console, 'error').mockImplementation(() => {}).mockRestore);

        const firstHandOver = fixture.deliver(message);
        const secondHandOver = fixture.deliver(message).then(() => steps.push('second hand-over ended'));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(steps).toEqual(['listener started']);
        first.resolve();
        await Promise.all([firstHandOver, secondHandOver]);

        expect(steps).toEqual(['listener started', 'second hand-over ended']);
    });

    it('ends a second hand-over that waited, so a lane\'s dispose does not hang, though the tab handed more messages than it remembers meanwhile', async () => {
        const fixture = createSubscriptionsFixture();
        const first = Promise.withResolvers<void>();
        fixture.subscriptions.subscribe('ws', 'app.ask.v1', async (message) => {
            if (message.raw.id.msgId === 'message-held') {
                await first.promise;
            }
        });
        const held = toWsMessage('message-held', undefined);
        const firstHandOver = fixture.deliver(held);
        const steps: string[] = [];
        const secondHandOver = fixture.deliver(held).then(() => steps.push('second hand-over ended'));
        for (let index = 0; index <= BROWSER_MESSAGE_HAND_OVERS_MAX_MESSAGES; index++) {
            await fixture.deliver(toWsMessage(`message-${index}`, undefined));
        }

        first.resolve();
        await firstHandOver;
        await secondHandOver;

        expect(steps).toEqual(['second hand-over ended']);
    });

    it('runs a message for the next user of the tab, which the user before handled, and does not read it handed for them', async () => {
        const fixture = createSubscriptionsFixture();
        const received: string[] = [];
        fixture.subscriptions.subscribe('ws', 'app.ask.v1', (message) => {
            received.push(`${fixture.readSessionId()} ${message.raw.id.msgId}`);
        });
        const message = toWsMessage('message-1', undefined);
        await fixture.deliver(message);
        const before = fixture.readSessionId();

        fixture.connectAs('session-next');
        expect(fixture.handOvers.toSessionHandOvers('session-next').isHanded(message.id)).toBe(false);
        await fixture.deliver(message);

        expect(received).toEqual([`${before} message-1`, 'session-next message-1']);
        expect(fixture.handOvers.toSessionHandOvers(before).isHanded(message.id)).toBe(true);
    });

    it('takes one message id from two senders as two messages', async () => {
        const fixture = createSubscriptionsFixture();
        const received: string[] = [];
        fixture.subscriptions.subscribe('ws', 'app.ask.v1', (message) => {
            received.push(`${message.raw.id.senderId} ${message.raw.id.msgId}`);
        });
        const message = toWsMessage('message-1', undefined);

        await fixture.deliver(message);
        await fixture.deliver({ ...message, id: { ...message.id, senderId: 'peer-2' } });

        expect(received).toEqual(['peer-1 message-1', 'peer-2 message-1']);
    });

    it('tells the session a message is handed once its listeners were handed it, whatever came of it', async () => {
        const fixture = createSubscriptionsFixture();
        onTestFinished(vi.spyOn(console, 'error').mockImplementation(() => undefined).mockRestore);
        fixture.subscriptions.subscribe('ws', 'app.ask.v1', (message) => {
            if (message.raw.id.msgId === 'message-2') {
                throw new Error('The app failed on this message');
            }
        });
        const handled = toWsMessage('message-1', undefined);
        const failed = toWsMessage('message-2', undefined);
        const unheard = { ...toWsMessage('message-3', undefined), payload: { typeId: 'app.other.v1', resource: '{}' } };

        await fixture.deliver(handled);
        await fixture.deliver(failed);
        await fixture.deliver(unheard);

        const lanes = fixture.handOvers.toSessionHandOvers('session-1');
        expect([handled, failed, unheard, toWsMessage('message-4', undefined)].map((message) => lanes.isHanded(message.id)))
            .toEqual([true, true, false, false]);
    });
});

interface SubscriptionsFixture {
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

function createSubscriptionsFixture(): SubscriptionsFixture {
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

function toWsMessage(msgId: string, replyToMsgId: string | undefined): ALMessage {
    return {
        id: { v: 4, msgId, ts: 0, senderId: 'peer-1', traceId: 'trace-browser-rallar-message-subscriptions' },
        route: { topicId: 'app.ask', contextId: 'world', resourceId: 'resource-1' },
        payload: { typeId: 'app.ask.v1', resource: JSON.stringify({ text: 'hello' }) },
        ...(replyToMsgId === undefined ? {} : { actions: { corrId: replyToMsgId, replyToMsgId } })
    };
}
