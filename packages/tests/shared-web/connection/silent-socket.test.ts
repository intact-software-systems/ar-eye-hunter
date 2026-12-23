import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { BrowserServerClockSession } from '@shared-web/browser/connection/server-clock/browser-server-clock-session.ts';
import { startDefaultBrowserServerClockSession } from '@shared-web/browser/connection/server-clock/start-default-browser-server-clock-session.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import {
    createDefaultWsQueueBoxClientService,
    DEFAULT_WS_QUEUE_BOX_CLIENT_RECONNECT_OPTIONS,
    type WsQueueBoxClientService
} from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';
import { replyToSocketClockRequest } from '@shared/websocket/socket-clock.ts';

import { TestWebSocket } from '../../shared/websocket/test-web-socket.ts';

/** What the network path does with a clock request: how long its answer takes, or none at all. */
type ReadAnswerDelayMs = () => number | undefined;

interface ConnectedPage {
    readonly client: JsonWebSocketClient;
    readonly service: WsQueueBoxClientService;
    readonly clock: BrowserServerClockSession;
    readonly closedAtMs: readonly number[];
    readonly readHttpClockReads: () => number;
    setAnswerDelay(readAnswerDelayMs: ReadAnswerDelayMs): void;
}

const NEVER: ReadAnswerDelayMs = () => undefined;
const FAST: ReadAnswerDelayMs = () => 40;

/** A page whose sockets open at once and whose clock is renewed over them, 15 s after each answer. */
async function connectPage(): Promise<ConnectedPage> {
    let readAnswerDelayMs = FAST;
    vi.stubGlobal(
        'WebSocket',
        class extends TestWebSocket {
            constructor(url: string) {
                super(url);
                queueMicrotask(() => this.open());
            }

            override send(text: string): number {
                const delayMs = readAnswerDelayMs();
                const reply = replyToSocketClockRequest(text, { serverPeerId: 'server', build: null }, () => Date.now());
                if (delayMs !== undefined && reply !== undefined) {
                    setTimeout(() => this.receive(reply), delayMs);
                }
                return super.send(text);
            }
        }
    );
    let httpClockReads = 0;
    vi.stubGlobal('fetch', async () => {
        httpClockReads += 1;
        return Response.json({ serverPeerId: 'server', serverNowEpochMs: Date.now(), build: null });
    });
    const client = new JsonWebSocketClient('ws://test', createPassThroughTransportFaultPort());
    const service = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        outbox: new InMemoryQueueBox(new Map()),
        socket: client,
        sessionId: 'session',
        serverPeerId: 'server',
        newConnectionRequestId: undefined,
        reconnect: DEFAULT_WS_QUEUE_BOX_CLIENT_RECONNECT_OPTIONS
    });
    await client.connect();
    service.enableReconnect();
    const closedAtMs: number[] = [];
    client.onWebsocketCallbacksDo('test', { onClose: () => closedAtMs.push(performance.now()) });
    const clock = await startDefaultBrowserServerClockSession({
        baseUrl: 'https://test',
        readSocket: () => client.ws,
        dropSilentSocket: () => client.dropSilentSocket(),
        serverPeerId: 'server',
        signal: undefined,
        renewalDiagnostics: () => {},
        serverBuildSink: () => {}
    });
    onTestFinished(async () => {
        await clock.close();
        await service.close();
    });
    return {
        client,
        service,
        clock,
        closedAtMs,
        readHttpClockReads: () => httpClockReads,
        setAnswerDelay: (next) => {
            readAnswerDelayMs = next;
        }
    };
}

function readOpenSocket(page: ConnectedPage): TestWebSocket {
    const socket = page.client.ws;
    if (!(socket instanceof TestWebSocket) || socket.readyState !== TestWebSocket.OPEN) {
        throw new Error('The page has no open socket');
    }
    return socket;
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'performance'] });
    TestWebSocket.instances.length = 0;
    onTestFinished(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });
});

describe('a socket whose network path died without a close', () => {
    it.each([
        { diesAt: 'just before a clock request', atMs: 14_999, closedAfterMs: 11_501 },
        { diesAt: 'just after a clock answer', atMs: 15_041, closedAfterMs: 26_499 }
    ])('is closed $closedAfterMs ms after the path dies $diesAt, and reconnected', async ({ atMs, closedAfterMs }) => {
        const page = await connectPage();
        const dead = readOpenSocket(page);
        await vi.advanceTimersByTimeAsync(atMs);
        page.setAnswerDelay(NEVER);
        const diedAtMs = performance.now();

        await vi.advanceTimersByTimeAsync(closedAfterMs - 1);
        expect(page.closedAtMs).toEqual([]);
        page.setAnswerDelay(FAST);
        await vi.advanceTimersByTimeAsync(1);

        expect(page.closedAtMs).toEqual([diedAtMs + closedAfterMs]);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(readOpenSocket(page)).not.toBe(dead);
        expect(TestWebSocket.instances).toHaveLength(2);
        expect(page.closedAtMs).toHaveLength(1);
        expect(page.clock.signal.aborted).toBe(false);
    });

    it('is given four whole requests of silence after the last frame', async () => {
        const page = await connectPage();
        page.setAnswerDelay(NEVER);
        await vi.advanceTimersByTimeAsync(16_000);
        readOpenSocket(page).receive('{}');

        await vi.advanceTimersByTimeAsync(30_499 - 16_000);
        expect(page.closedAtMs).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);

        // The request sent at 15 s met a frame, so the one sent at 17.5 s is the first unanswered one.
        expect(page.closedAtMs).toEqual([30_500]);
    });

    it('is closed again when the path of its replacement dies too', async () => {
        const page = await connectPage();
        page.setAnswerDelay(NEVER);

        await vi.advanceTimersByTimeAsync(70_000);

        // Each socket gets its own four requests; the clock was read over HTTP only for the connect.
        expect(page.closedAtMs.length).toBeGreaterThan(1);
        expect(TestWebSocket.instances[1]!.sent.length).toBe(4);
    });
});

describe('a socket that is alive', () => {
    it.each([3_000, 5_000, 8_000])('stays when every clock answer takes %i ms', async (delayMs) => {
        const page = await connectPage();
        page.setAnswerDelay(() => delayMs);

        await vi.advanceTimersByTimeAsync(10 * 60_000);

        expect(page.closedAtMs).toEqual([]);
        expect(TestWebSocket.instances).toHaveLength(1);
    });

    it.each(['text', 'binary'])('stays when other %s frames arrive but no clock answer does', async (kind) => {
        const page = await connectPage();
        page.setAnswerDelay(NEVER);
        const socket = readOpenSocket(page);

        for (let atMs = 0; atMs < 10 * 60_000; atMs += 9_000) {
            await vi.advanceTimersByTimeAsync(9_000);
            socket.receive(kind === 'text' ? '{}' : new ArrayBuffer(1));
        }

        expect(page.closedAtMs).toEqual([]);
    });

    it('is not closed for clock reads over HTTP that go unanswered while it is not open', async () => {
        const page = await connectPage();
        const socket = readOpenSocket(page);
        page.service.disableReconnect();
        socket.readyState = TestWebSocket.CLOSING;
        vi.stubGlobal('fetch', () => new Promise(() => {}));

        await vi.advanceTimersByTimeAsync(120_000);

        expect(socket.sent).toEqual([]);
        expect(socket.closedWith).toBeUndefined();
        expect(page.closedAtMs).toEqual([]);
    });
});

describe('a connection that ended while its clock requests went unanswered', () => {
    const documentOfPage = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState });
    it.each<[string, (page: ConnectedPage) => void]>([
        ['its page disconnected', (page) => void page.clock.close()],
        ['its page was hidden', () => {
            documentOfPage.visibilityState = 'hidden';
            documentOfPage.dispatchEvent(new Event('visibilitychange'));
        }]
    ])('leaves the socket alone once %s', async (_name, end) => {
        vi.stubGlobal('document', documentOfPage);
        const page = await connectPage();
        const socket = readOpenSocket(page);
        page.setAnswerDelay(NEVER);
        await vi.advanceTimersByTimeAsync(26_400);

        end(page);
        await vi.advanceTimersByTimeAsync(120_000);

        expect(page.clock.signal.aborted).toBe(true);
        expect(socket.sent).toHaveLength(4);
        expect(socket.closedWith).toBeUndefined();
        expect(page.closedAtMs).toEqual([]);
    });
});
