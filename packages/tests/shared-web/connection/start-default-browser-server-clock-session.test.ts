import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { TransientClockError } from '@shared-web/browser/connection/server-clock/read-server-clock-sample.ts';
import { startDefaultBrowserServerClockSession } from '@shared-web/browser/connection/server-clock/start-default-browser-server-clock-session.ts';
import type { PlatformBuild } from '@shared/api/api-config.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { replyToSocketClockRequest } from '@shared/websocket/socket-clock.ts';

class ClockSocket extends EventTarget {
    readonly readyState: WebSocket['readyState'];
    readonly requests: string[] = [];
    readonly #build: PlatformBuild | null;

    constructor(readyState: WebSocket['readyState'], build: PlatformBuild | null = null) {
        super();
        this.readyState = readyState;
        this.#build = build;
    }

    send(text: string): void {
        this.requests.push(text);
        const data = replyToSocketClockRequest(text, { serverPeerId: 'server', build: this.#build }, () => Date.now());
        this.dispatchEvent(new MessageEvent('message', { data }));
    }
}

function stubTimeEndpoint(build: PlatformBuild | null = null): { readonly reads: () => number; } {
    let reads = 0;
    vi.stubGlobal('fetch', async () => {
        reads += 1;
        return Response.json({ serverPeerId: 'server', serverNowEpochMs: Date.now(), build });
    });
    return { reads: () => reads };
}

function useFakeClock(): void {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'performance'] });
    onTestFinished(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });
}

describe('default browser clock acquisition', () => {
    it('preserves the caller abort reason while a time request ignores cancellation', async () => {
        const entered = Promise.withResolvers<void>();
        const response = Promise.withResolvers<Response>();
        vi.stubGlobal('fetch', () => {
            entered.resolve();
            return response.promise;
        });
        const controller = new AbortController();
        const reason = new Error('User left the lobby');
        const pending = startDefaultBrowserServerClockSession({
            baseUrl: 'https://test',
            readSocket: () => undefined,
            dropSilentSocket: () => {},
            directsRoom: () => true,
            serverPeerId: 'server',
            signal: controller.signal,
            renewalDiagnostics: () => {},
            serverBuildSink: () => {}
        });
        const rejection = expect(pending).rejects.toBe(reason);
        onTestFinished(() => {
            response.resolve(Response.json({ serverPeerId: 'server', serverNowEpochMs: Date.now(), build: null }));
            vi.unstubAllGlobals();
        });
        await entered.promise;
        controller.abort(reason);
        await rejection;
    });

    it.each([
        {
            name: 'every answer takes 900 ms',
            answer: async () => {
                await new Promise((resolve) => setTimeout(resolve, 900));
                return Response.json({ serverPeerId: 'server', serverNowEpochMs: Date.now(), build: null });
            },
            message: 'Your connection is too slow to play. Try again.',
            cause: new TransientClockError('Remote clock request exceeds the allowed round-trip time.')
        },
        {
            name: 'the server answers with HTTP 503',
            answer: async () => new Response(null, { status: 503 }),
            message: 'Server clock request returned HTTP 503.',
            cause: expect.objectContaining({ path: '/api/time', status: 503 })
        }
    ])('tells the player why the connection was refused when $name', async ({ answer, message, cause }) => {
        useFakeClock();
        vi.stubGlobal('fetch', answer);
        const refusal = startDefaultBrowserServerClockSession({
            baseUrl: 'https://test',
            readSocket: () => undefined,
            dropSilentSocket: () => {},
            directsRoom: () => true,
            serverPeerId: 'server',
            signal: undefined,
            renewalDiagnostics: () => {},
            serverBuildSink: () => {}
        }).then(() => undefined, toError);

        await vi.advanceTimersByTimeAsync(10_000);

        const error = await refusal;
        expect(error).toBeInstanceOf(TransientClockError);
        expect(error).toMatchObject({ message });
        expect(error?.cause).toEqual(cause);
    });
});

describe('default browser clock renewal', () => {
    // A tab whose socket another tab of the same session replaced must keep its clock over HTTP.
    it.each([
        ['no socket', undefined],
        ['a closed socket', new ClockSocket(3)]
    ])('renews over HTTP when the connection has %s', async (_name, socket) => {
        useFakeClock();
        const endpoint = stubTimeEndpoint();
        const session = await startDefaultBrowserServerClockSession({
            baseUrl: 'https://test',
            readSocket: () => socket,
            dropSilentSocket: () => {},
            directsRoom: () => true,
            serverPeerId: 'server',
            signal: undefined,
            renewalDiagnostics: () => {},
            serverBuildSink: () => {}
        });
        onTestFinished(() => session.close());

        await vi.advanceTimersByTimeAsync(35_000);

        expect(endpoint.reads()).toBeGreaterThan(1);
        expect(socket?.requests ?? []).toEqual([]);
        expect(session.readWindow().right).toBeDefined();
        expect(session.signal.aborted).toBe(false);
    });

    it('renews over the open socket without reading the HTTP time endpoint', async () => {
        useFakeClock();
        const endpoint = stubTimeEndpoint();
        const socket = new ClockSocket(1);
        const session = await startDefaultBrowserServerClockSession({
            baseUrl: 'https://test',
            readSocket: () => socket,
            dropSilentSocket: () => {},
            directsRoom: () => true,
            serverPeerId: 'server',
            signal: undefined,
            renewalDiagnostics: () => {},
            serverBuildSink: () => {}
        });
        onTestFinished(() => session.close());
        expect(endpoint.reads()).toBe(1);

        await vi.advanceTimersByTimeAsync(35_000);

        // Renewals at 15 s and 30 s.
        expect(socket.requests).toHaveLength(2);
        expect(endpoint.reads()).toBe(1);
        expect(session.readWindow().right).toBeDefined();
    });

    it('states the server build of each observation it adopts, over HTTP and over the socket', async () => {
        useFakeClock();
        const httpBuild: PlatformBuild = { id: 'a'.repeat(40), committedAtEpochMs: 1_000 };
        const socketBuild: PlatformBuild = { id: 'b'.repeat(40), committedAtEpochMs: 2_000 };
        stubTimeEndpoint(httpBuild);
        const socket = new ClockSocket(1, socketBuild);
        const builds: (PlatformBuild | null)[] = [];
        const session = await startDefaultBrowserServerClockSession({
            baseUrl: 'https://test',
            readSocket: () => socket,
            dropSilentSocket: () => {},
            directsRoom: () => true,
            serverPeerId: 'server',
            signal: undefined,
            renewalDiagnostics: () => {},
            serverBuildSink: (build) => {
                builds.push(build);
            }
        });
        onTestFinished(() => session.close());

        await vi.advanceTimersByTimeAsync(20_000);

        expect(builds).toEqual([httpBuild, socketBuild]);
    });
});
