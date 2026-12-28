import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { BrowserServerClockSession } from '@shared-web/browser/connection/server-clock/browser-server-clock-session.ts';
import { MAX_MS_SINCE_FIRST_FAILED_CLOCK_REQUEST } from '@shared-web/browser/connection/server-clock/socket-clock-watch.ts';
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
import { BUSY_PAGE_ANSWERS_MS } from './browser-server-clock-fixture.ts';

/** What the network path does with a clock request: how long its answer takes, or none at all. */
type ReadAnswerDelayMs = () => number | undefined;

interface RecordedRenewalFailure {
    readonly remainingAgeMs: number;
    readonly afterClockEnd: boolean;
}

interface ConnectedPage {
    readonly client: JsonWebSocketClient;
    readonly service: WsQueueBoxClientService;
    readonly clock: BrowserServerClockSession;
    readonly closedAtMs: readonly number[];
    readonly renewalFailures: readonly RecordedRenewalFailure[];
    readonly readHttpClockReads: () => number;
    /** Whether the page is the appointed director of a room; every page here is until a test says otherwise. */
    setDirectsRoom(directsRoom: boolean): void;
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
    let directsRoom = true;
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
    const renewalFailures: RecordedRenewalFailure[] = [];
    const clock = await startDefaultBrowserServerClockSession({
        baseUrl: 'https://test',
        readSocket: () => client.ws,
        dropSilentSocket: () => client.dropSilentSocket(),
        directsRoom: () => directsRoom,
        serverPeerId: 'server',
        signal: undefined,
        renewalDiagnostics: ({ remainingAgeMs }) => {
            renewalFailures.push({ remainingAgeMs, afterClockEnd: clock.signal.aborted });
        },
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
        renewalFailures,
        readHttpClockReads: () => httpClockReads,
        setDirectsRoom: (next) => {
            directsRoom = next;
        },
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
    it.each([3_000, 5_000, 8_000])('is not dropped when every clock answer takes %i ms', async (delayMs) => {
        const page = await connectPage();
        page.setAnswerDelay(() => delayMs);

        await vi.advanceTimersByTimeAsync(MAX_MS_SINCE_FIRST_FAILED_CLOCK_REQUEST - 1);

        expect(page.clock.signal.aborted).toBe(false);
        expect(page.closedAtMs).toEqual([]);
        expect(TestWebSocket.instances).toHaveLength(1);
    });

    it.each(['text', 'binary'])('is not dropped when other %s frames arrive but no clock answer does', async (kind) => {
        const page = await connectPage();
        page.setAnswerDelay(NEVER);
        const socket = readOpenSocket(page);

        for (let atMs = 9_000; atMs < MAX_MS_SINCE_FIRST_FAILED_CLOCK_REQUEST; atMs += 9_000) {
            await vi.advanceTimersByTimeAsync(9_000);
            socket.receive(kind === 'text' ? '{}' : new ArrayBuffer(1));
        }

        expect(page.clock.signal.aborted).toBe(false);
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

describe('an open socket that gives no good clock answer', () => {
    /** The answer to the first renewal, sent at 15 s; the next request is sent 15 s after it. */
    const LAST_GOOD_ANSWER_AT_MS = 15_040;
    const RENEWAL_INTERVAL_MS = 15_000;
    const REQUEST_TIMEOUT_MS = 2_000;
    /** A failed request takes up to its timeout, after a wait of up to 2 s. */
    const MAX_LATE_MS = 4_000;

    /** When the clock ended, on the page's own clock. */
    function recordClockEnd(page: ConnectedPage): { readonly atMs: () => number | undefined; } {
        let endedAtMs: number | undefined;
        page.clock.signal.addEventListener('abort', () => {
            endedAtMs = performance.now();
        });
        return { atMs: () => endedAtMs };
    }

    it.each([1_500, 2_500])('ends the connection when every answer takes %i ms after a good one', async (delayMs) => {
        const page = await connectPage();
        const end = recordClockEnd(page);
        await vi.advanceTimersByTimeAsync(LAST_GOOD_ANSWER_AT_MS);
        page.setAnswerDelay(() => delayMs);

        const firstFailureAfterMs = RENEWAL_INTERVAL_MS + Math.min(delayMs, REQUEST_TIMEOUT_MS);
        await vi.advanceTimersByTimeAsync(firstFailureAfterMs + MAX_MS_SINCE_FIRST_FAILED_CLOCK_REQUEST - 1);
        expect(end.atMs()).toBeUndefined();
        expect(page.clock.readWindow().right).toBeDefined();
        await vi.advanceTimersByTimeAsync(1 + MAX_LATE_MS);

        expect((end.atMs() ?? 0) - LAST_GOOD_ANSWER_AT_MS).toBeGreaterThan(65_000);
        expect((end.atMs() ?? 0) - LAST_GOOD_ANSWER_AT_MS).toBeLessThanOrEqual(71_000);
        expect((page.clock.signal.reason as Error).message).toBe('No good clock answer over the open socket in time.');
        expect(page.renewalFailures.at(-2)?.afterClockEnd).toBe(false);
        expect(page.renewalFailures.at(-1)?.afterClockEnd).toBe(true);
        expect(page.renewalFailures.at(-1)?.remainingAgeMs).toBeGreaterThan(0);
        expect(page.closedAtMs).toEqual([]);
        const requests = readOpenSocket(page).sent.length;
        await vi.advanceTimersByTimeAsync(MAX_MS_SINCE_FIRST_FAILED_CLOCK_REQUEST);
        expect(readOpenSocket(page).sent).toHaveLength(requests);
    });

    it('keeps a busy page connected whose slow answers include some over the limit', async () => {
        const page = await connectPage();
        let answers = 0;
        page.setAnswerDelay(() => BUSY_PAGE_ANSWERS_MS[answers++ % BUSY_PAGE_ANSWERS_MS.length]);

        await vi.advanceTimersByTimeAsync(30 * 60_000);

        expect(page.clock.signal.aborted).toBe(false);
        expect(answers).toBeGreaterThan(100);
        expect(page.closedAtMs).toEqual([]);
    });

    it('counts anew from one good answer', async () => {
        const page = await connectPage();
        const end = recordClockEnd(page);
        await vi.advanceTimersByTimeAsync(LAST_GOOD_ANSWER_AT_MS);
        page.setAnswerDelay(() => 2_500);
        await vi.advanceTimersByTimeAsync(MAX_MS_SINCE_FIRST_FAILED_CLOCK_REQUEST);
        let goodAnswerAtMs = 0;
        page.setAnswerDelay(() => {
            page.setAnswerDelay(() => 2_500);
            goodAnswerAtMs = performance.now() + 40;
            return 40;
        });

        await vi.advanceTimersByTimeAsync(MAX_MS_SINCE_FIRST_FAILED_CLOCK_REQUEST + 30_000);

        const firstFailureAtMs = goodAnswerAtMs + RENEWAL_INTERVAL_MS + REQUEST_TIMEOUT_MS;
        expect(end.atMs()).toBeGreaterThanOrEqual(firstFailureAtMs + MAX_MS_SINCE_FIRST_FAILED_CLOCK_REQUEST);
        expect(end.atMs()).toBeLessThanOrEqual(firstFailureAtMs + MAX_MS_SINCE_FIRST_FAILED_CLOCK_REQUEST + MAX_LATE_MS);
    });

    it('counts anew for a new socket, and not the 5 minutes without one', async () => {
        const page = await connectPage();
        page.setAnswerDelay(() => 2_500);
        await vi.advanceTimersByTimeAsync(20_000);
        page.service.disableReconnect();
        vi.stubGlobal('fetch', async () => Promise.reject(new Error('offline')));
        readOpenSocket(page).disconnect(1006, 'network-lost');

        await vi.advanceTimersByTimeAsync(5 * 60_000);
        expect(page.clock.signal.aborted).toBe(false);
        await page.client.connect();
        await vi.advanceTimersByTimeAsync(MAX_MS_SINCE_FIRST_FAILED_CLOCK_REQUEST);
        expect(page.clock.signal.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(20_000);

        expect((page.clock.signal.reason as Error).message).toBe('No good clock answer over the open socket in time.');
    });

    it('does not end the connection for a request its socket closed under', async () => {
        const page = await connectPage();
        await vi.advanceTimersByTimeAsync(LAST_GOOD_ANSWER_AT_MS);
        page.setAnswerDelay(() => 2_500);
        // From the good answer, requests fail after 17 s, 19.5 s, 22.5 s, 26.5 s and then every 4 s. The socket closes
        // 1 ms before the first failure past the limit.
        const endingFailureAfterMs = 26_500 + 4_000 * Math.ceil((17_000 + MAX_MS_SINCE_FIRST_FAILED_CLOCK_REQUEST - 26_500) / 4_000);
        await vi.advanceTimersByTimeAsync(endingFailureAfterMs - 1);

        readOpenSocket(page).disconnect(1006, 'network-lost');
        await vi.advanceTimersByTimeAsync(5_000);

        expect(page.clock.signal.aborted).toBe(false);
        expect(TestWebSocket.instances).toHaveLength(2);
    });

    it('leaves a path that dies while its answers are late to the silent-socket rule', async () => {
        const page = await connectPage();
        page.setAnswerDelay(() => 2_500);
        await vi.advanceTimersByTimeAsync(MAX_MS_SINCE_FIRST_FAILED_CLOCK_REQUEST - 10_000);
        page.setAnswerDelay(NEVER);

        await vi.advanceTimersByTimeAsync(20_000);

        expect(page.closedAtMs).toHaveLength(1);
        expect(page.clock.signal.aborted).toBe(false);
    });
});

describe('a page that directs no room', () => {
    it.each([1_500, 2_500, 8_000])('stays connected while every clock answer takes %i ms, and its time stays true', async (delayMs) => {
        const page = await connectPage();
        page.setDirectsRoom(false);
        await vi.advanceTimersByTimeAsync(15_040);
        page.setAnswerDelay(() => delayMs);

        for (let passedMs = 0; passedMs < 7 * 60_000; passedMs += 10_000) {
            await vi.advanceTimersByTimeAsync(10_000);
            const window = page.clock.readWindow().right;
            expect(window?.earliestEpochMs).toBeLessThanOrEqual(Date.now());
            expect(window?.latestEpochMs).toBeGreaterThanOrEqual(Date.now());
        }

        expect(page.clock.signal.aborted).toBe(false);
        expect(page.closedAtMs).toEqual([]);
        expect(TestWebSocket.instances).toHaveLength(1);
    });

    it('still ends its connection once its time is no longer known to within a second', async () => {
        const page = await connectPage();
        page.setDirectsRoom(false);
        page.setAnswerDelay(() => 2_500);

        await vi.advanceTimersByTimeAsync(10 * 60_000);

        expect(page.clock.signal.aborted).toBe(true);
        expect((page.clock.signal.reason as Error).message).not.toBe('No good clock answer over the open socket in time.');
    });

    it('still has a socket dropped that meets only silence', async () => {
        const page = await connectPage();
        page.setDirectsRoom(false);
        await vi.advanceTimersByTimeAsync(14_999);
        page.setAnswerDelay(NEVER);

        await vi.advanceTimersByTimeAsync(11_501);

        expect(page.closedAtMs).toHaveLength(1);
        expect(page.clock.signal.aborted).toBe(false);
    });

    it('loses its connection at the next failure when it becomes a room\'s director while its answers are late', async () => {
        const page = await connectPage();
        page.setDirectsRoom(false);
        await vi.advanceTimersByTimeAsync(15_040);
        page.setAnswerDelay(() => 2_500);
        await vi.advanceTimersByTimeAsync(2 * MAX_MS_SINCE_FIRST_FAILED_CLOCK_REQUEST);
        expect(page.clock.signal.aborted).toBe(false);

        page.setDirectsRoom(true);
        await vi.advanceTimersByTimeAsync(4_000);

        expect((page.clock.signal.reason as Error).message).toBe('No good clock answer over the open socket in time.');
    });
});

describe('a visible page that stood still for longer than the limit', () => {
    /** As in a dialog or a long block: both clocks go on, and no timer or frame is handled. */
    function stallPage(): void {
        const stalledMs = MAX_MS_SINCE_FIRST_FAILED_CLOCK_REQUEST + 30_000;
        const readMonotonicMs = performance.now.bind(performance);
        const stalled = vi.spyOn(performance, 'now').mockImplementation(() => readMonotonicMs() + stalledMs);
        onTestFinished(() => stalled.mockRestore());
        vi.setSystemTime(Date.now() + stalledMs);
    }

    it('stays connected when one late answer follows a stall between requests', async () => {
        const page = await connectPage();
        await vi.advanceTimersByTimeAsync(20_000);
        stallPage();
        page.setAnswerDelay(() => {
            page.setAnswerDelay(FAST);
            return 2_500;
        });

        await vi.advanceTimersByTimeAsync(40_000);

        expect(page.renewalFailures).toHaveLength(1);
        expect(page.clock.signal.aborted).toBe(false);
        expect(page.closedAtMs).toEqual([]);
    });

    it('stays connected when it stalled during a healthy request', async () => {
        const page = await connectPage();
        await vi.advanceTimersByTimeAsync(15_010);
        stallPage();

        await vi.advanceTimersByTimeAsync(40_000);

        expect(page.renewalFailures).toHaveLength(1);
        expect(page.clock.signal.aborted).toBe(false);
        expect(page.closedAtMs).toEqual([]);
    });

    it('reconnects over a new socket when its path died meanwhile', async () => {
        const page = await connectPage();
        await vi.advanceTimersByTimeAsync(20_000);
        const dead = readOpenSocket(page);
        stallPage();
        page.setAnswerDelay(() => page.client.ws === dead ? undefined : 40);

        await vi.advanceTimersByTimeAsync(40_000);

        expect(page.closedAtMs).toHaveLength(1);
        expect(readOpenSocket(page)).not.toBe(dead);
        expect(page.clock.signal.aborted).toBe(false);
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
