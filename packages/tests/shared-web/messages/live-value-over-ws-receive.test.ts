import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { createBrowserWebSocketInbox } from '@shared-web/browser/websocket/browser-websocket-inbox.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { readALNoneKeptReport } from '@shared/al-contracts/none-kept/read-al-none-kept-report.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { createDefaultWsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import {
    addFastMessageProcess,
    createFastMessage,
    createLiveValue,
    LIVE_TOPIC
} from '../../shared-server/rallar-system/communication/fast-message-fixture.ts';
import { createRtcSignalingRoom } from '../../shared-server/rallar-system/communication/rtc-signaling-fixture.ts';
import { A, createCluster } from '../../shared-server/rallar-system/replica-link/replica-link-test-cluster.ts';
import { decodeSentALMessage } from '../../shared/al-contracts/wire-form/decode-sent-al-message.ts';
import { TestWebSocket } from '../../shared/websocket/test-web-socket.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { createSubscriptionsFixture } from './browser-rallar-message-subscriptions-fixture.ts';

beforeEach(() => {
    vi.stubGlobal('WebSocket', TestWebSocket);
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    TestWebSocket.instances.length = 0;
});

interface ReceivingPage {
    readonly socket: TestWebSocket;
    /** Attaches the application's listeners, as the end of a connect does. */
    attachListeners(): void;
    /** Adds another listener of the application. */
    subscribe(listen: (name: string) => void): () => void;
    /** The frames a real server writes for the values, which it stores nowhere. */
    passOn(...values: readonly ALMessage[]): Promise<readonly string[]>;
}

async function openReceivingPage(listen: (name: string) => void | Promise<void>): Promise<ReceivingPage> {
    const page = await openConnectingPage(listen);
    page.attachListeners();
    return page;
}

/** A page whose socket is open and whose application listens to nothing yet. */
async function openConnectingPage(listen: (name: string) => void | Promise<void>): Promise<ReceivingPage> {
    const page = createSubscriptionsFixture();
    const sessionId = page.readSessionId();
    const service = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        socket: new JsonWebSocketClient('ws://live-receive', createPassThroughTransportFaultPort()),
        outbox: new InMemoryQueueBox(),
        sessionId,
        serverPeerId: 'server',
        appHandOvers: page.handOvers.toSessionHandOvers(sessionId)
    }).enableDefaultCallbacks();
    onTestFinished(() => service.close());
    const inbox = createBrowserWebSocketInbox({
        readMiddleware: () => {
            const context = createDefaultApiMiddlewareTestDouble();
            return { ...context, middleware: { ...context.middleware, webSocketQueueBox: service } };
        }
    });
    const subscribe = (listener: (name: string) => void | Promise<void>) =>
        page.subscriptions.subscribe<{ name: string; }>('ws', { topicId: LIVE_TOPIC, typeId: 'input.v1' }, (message) => listener(message.payload.name));
    subscribe(listen);
    const connecting = service.socket.connect();
    await Promise.resolve();
    const socket = TestWebSocket.instances.at(-1)!;
    socket.open();
    await connecting;

    const server = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', sessionId]));
    const serverSide = await server.connect(sessionId);
    return {
        socket,
        subscribe,
        attachListeners: () => void inbox.subscribe({ id: 'messages', order: 20, onMessage: page.deliver }),
        passOn: async (...values) => {
            const before = serverSide.sent.length;
            for (const value of values) {
                await server.hand(value);
            }
            const frames = serverSide.sent.slice(before);
            expect(frames).toHaveLength(values.length);
            expect(server.ingress.admission.data.size).toBe(0);
            return frames;
        }
    };
}

/** Long enough for a value that is shown too late, or at all, to show itself. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

/** Value `n` of one stream, `n` milliseconds newer than value 0. */
function createValue(n: number): ALMessage {
    const value = createLiveValue(`${n}`);
    const createdAtMs = value.id.ts + n;
    return { ...value, id: { ...value.id, ts: createdAtMs }, audit: { ...value.audit!, createdTs: createdAtMs } };
}

describe('a live value the server passed on directly, at the page that receives it', () => {
    it('is shown once, and not at all when a newer one of its stream was shown before it', async () => {
        const shown: string[] = [];
        const page = await openReceivingPage((name) => void shown.push(name));
        const values = [1, 2, 3, 4].map((n) => createValue(n));

        for (const value of [1, 1, 3, 2, 4].map((n) => values[n - 1]!)) {
            (await page.passOn(value)).forEach((frame) => page.socket.receive(frame));
        }

        await vi.waitFor(() => expect(shown).toContain('4'));
        await settle();
        expect(shown).toEqual(['1', '3', '4']);
    });

    it('is shown while the listener never settles on another message, nor on the values before it', async () => {
        const shown: string[] = [];
        const page = await openReceivingPage(async (name) => {
            shown.push(name);
            await new Promise<void>((_, reject) => onTestFinished(() => reject(new Error('The case ended'))));
        });
        page.socket.receive(JSON.stringify(createFastMessage('chat', { topicId: LIVE_TOPIC, reliability: 'best-effort' })));
        await vi.waitFor(() => expect(shown).toEqual(['chat']));

        (await page.passOn(createValue(1), createValue(2))).forEach((frame) => page.socket.receive(frame));

        await vi.waitFor(() => expect(shown).toEqual(['chat', '1', '2']));
    });

    it('is refused when it comes late, and 3 s of such values are told to the sender', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const page = await openReceivingPage(() => {});

        for (let sent = 0; sent <= 6; sent += 1) {
            const [frame] = await page.passOn(createLiveValue(`${sent}`, { ttlMs: 250 }));
            vi.setSystemTime(Date.now() + 500);
            page.socket.receive(frame!);
            await new Promise((resolve) => setImmediate(resolve));
        }

        await vi.waitFor(() => expect(page.socket.sent).toHaveLength(1));
        expect(readALNoneKeptReport(decodeSentALMessage(page.socket.sent[0]!))).toMatchObject({ toPeerId: 'sender' });
    });

    it('is kept while the page connects, and then none is shown late or after a newer one', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const shown: string[] = [];
        const page = await openConnectingPage((name) => void shown.push(name));
        const expired = createLiveValue('expired', { ttlMs: 250 });
        const receive = async (value: ALMessage) => (await page.passOn(value)).forEach((frame) => page.socket.receive(frame));

        await receive(expired);
        vi.setSystemTime(Date.now() + 500);
        const values = [1, 2, 3, 4].map((n) => createValue(n));
        for (const value of [1, 3, 2, 4].map((n) => values[n - 1]!)) {
            await receive(value);
        }
        await settle();
        expect(shown).toEqual([]);
        page.attachListeners();

        await vi.waitFor(() => expect(shown).toContain('4'));
        await settle();
        expect(shown).toEqual(['1', '3', '4']);
    });

    it('is shown to each listener registered in the turn of the first, also to one that stops at its first value', async () => {
        const logged: string[] = [];
        vi.spyOn(console, 'error').mockImplementation((entry) => void logged.push(String(entry)));
        const shown: string[] = [];
        const page = await openConnectingPage((name) => void shown.push(`first ${name}`));
        (await page.passOn(createValue(1))).forEach((frame) => page.socket.receive(frame));
        await settle();

        page.attachListeners();
        const unsubscribe = page.subscribe((name) => {
            shown.push(`second ${name}`);
            unsubscribe();
        });
        await vi.waitFor(() => expect(shown).toEqual(['first 1', 'second 1']));
        (await page.passOn(createValue(2))).forEach((frame) => page.socket.receive(frame));

        await vi.waitFor(() => expect(shown).toContain('first 2'));
        await settle();
        expect(shown).toEqual(['first 1', 'second 1', 'first 2']);
        expect(logged).toEqual([]);
    });
});
