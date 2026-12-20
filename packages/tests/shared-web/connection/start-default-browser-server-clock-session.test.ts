import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { BrowserServerClockSession } from '@shared-web/browser/connection/server-clock/browser-server-clock-session.ts';
import { startDefaultBrowserServerClockSession } from '@shared-web/browser/connection/server-clock/start-default-browser-server-clock-session.ts';
import type { PlatformBuild } from '@shared/api/api-config.ts';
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

/** From the first renewal on, every time read answers 600 ms late, past the 500 ms bound, for `slowForMs`. */
function stubSlowRenewalsFor(slowForMs: number): () => number | undefined {
    let reads = 0;
    let firstRenewalAtMs: number | undefined;
    vi.stubGlobal('fetch', async () => {
        if (++reads === 2) {
            firstRenewalAtMs = performance.now();
        }
        if (firstRenewalAtMs !== undefined && performance.now() < firstRenewalAtMs + slowForMs) {
            await new Promise((resolve) => setTimeout(resolve, 600));
        }
        return Response.json({ serverPeerId: 'server', serverNowEpochMs: Date.now(), build: null });
    });
    return () => firstRenewalAtMs;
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
});

describe('default browser clock renewal', () => {
    // A tab whose socket another tab of the same session replaced must keep its clock over HTTP.
    it.each([
        ['no socket', undefined],
        ['a closed socket', new ClockSocket(3)]
    ])('renews over HTTP past the clock age when the connection has %s', async (_name, socket) => {
        useFakeClock();
        const endpoint = stubTimeEndpoint();
        const session = await startDefaultBrowserServerClockSession({
            baseUrl: 'https://test',
            readSocket: () => socket,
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

    it.each([[12_000, false], [40_000, true]] as const)(
        'keeps the clock when renewal samples beyond the round-trip bound last %i ms, else ends it at expiry',
        async (slowForMs, expired) => {
            useFakeClock();
            const readFirstRenewalAtMs = stubSlowRenewalsFor(slowForMs);
            const failures: BrowserServerClockSession.RenewalFailure[] = [];
            const session = await startDefaultBrowserServerClockSession({
                baseUrl: 'https://test',
                readSocket: () => undefined,
                serverPeerId: 'server',
                signal: undefined,
                renewalDiagnostics: (failure) => failures.push(failure),
                serverBuildSink: () => {}
            });
            onTestFinished(() => session.close());

            await vi.advanceTimersByTimeAsync(45_000);

            expect(readFirstRenewalAtMs()).toBeDefined();
            expect((session.signal.reason as Error | undefined)?.message).toBe(
                expired ? 'Remote clock observation has expired.' : undefined
            );
            expect(session.readWindow().right !== undefined).toBe(!expired);
            expect(failures.length).toBeGreaterThan(0);
            expect(failures.every(({ code }) => code === 'invalid-observation' || code === 'discontinuity')).toBe(true);
        }
    );

    it('renews over the open socket without reading the HTTP time endpoint', async () => {
        useFakeClock();
        const endpoint = stubTimeEndpoint();
        const socket = new ClockSocket(1);
        const session = await startDefaultBrowserServerClockSession({
            baseUrl: 'https://test',
            readSocket: () => socket,
            serverPeerId: 'server',
            signal: undefined,
            renewalDiagnostics: () => {},
            serverBuildSink: () => {}
        });
        onTestFinished(() => session.close());
        expect(endpoint.reads()).toBe(1);

        await vi.advanceTimersByTimeAsync(35_000);

        // Renewals at half the 30 s maximum age: 15 s and 30 s.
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
