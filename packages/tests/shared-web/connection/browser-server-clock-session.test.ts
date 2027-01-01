import { readSocketClockSample } from '@shared-web/browser/connection/server-clock/read-socket-clock-sample.ts';
import { describe, expect, it } from 'vitest';

import {
    BrowserServerClockSession,
    readBrowserServerCreationEpochMs,
    readBrowserServerExpiryEpochMs
} from '@shared-web/browser/connection/server-clock/browser-server-clock-session.ts';
import { BrowserServerClock } from '@shared-web/browser/connection/server-clock/browser-server-clock.ts';
import { Either } from '@shared/resilience/Either.ts';
import type { RemoteClockWindow } from '@shared/resilience/remote-clock.ts';

import { createManualTimers, type ManualTimers } from '../../shared/resilience/manual-timers.ts';

const clockConfig = {
    baseUrl: 'https://api.example.test',
    expectedServerPeerId: 'server',
    requestTimeoutMs: 50,
    policy: { maxUncertaintyMs: 52, maxRelativeDriftPpm: 0, maxMonotonicErrorMs: 0 },
    maxEntryUncertaintyMs: 52
};
/** An instant answer, 2 ms wide, reaches the 52 ms limit after 200 ms: 12.5% drift each way. */
const driftingClockConfig = { ...clockConfig, policy: { ...clockConfig.policy, maxRelativeDriftPpm: 125_000 } };
const retryPolicy = { retryBackoff: { baseMs: 50, maxMs: 50 }, acquisitionAttempts: 4 };
const productionRetryPolicy = { retryBackoff: { baseMs: 500, maxMs: 2_000 }, acquisitionAttempts: 4 };

/** Runs the manual timers until `pending` settles, so backoff waits between real fetches elapse. */
async function settleWithManualTimers<T>(timers: ManualTimers, pending: Promise<T>): Promise<T> {
    let settled = false;
    void pending.then(() => {
        settled = true;
    });
    while (!settled) {
        await new Promise((resolve) => setTimeout(resolve, 1));
        await timers.advance(100);
    }
    return pending;
}

/** Lets in-process fetches and their follow-up work run, a bounded number of turns, until `condition` holds. */
async function waitUntil(condition: () => boolean): Promise<void> {
    for (let turn = 0; turn < 100 && !condition(); turn += 1) {
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(condition()).toBe(true);
}

describe('browser server clock connection lifetime', () => {
    it.each(
        [
            ['zero acquisition attempts', { ...productionRetryPolicy, acquisitionAttempts: 0 }],
            ['fractional acquisition attempts', { ...productionRetryPolicy, acquisitionAttempts: 1.5 }],
            ['NaN acquisition attempts', { ...productionRetryPolicy, acquisitionAttempts: Number.NaN }],
            ['a zero backoff base', { ...productionRetryPolicy, retryBackoff: { baseMs: 0, maxMs: 2_000 } }],
            ['an infinite backoff cap', {
                ...productionRetryPolicy,
                retryBackoff: { baseMs: 500, maxMs: Number.POSITIVE_INFINITY }
            }]
        ] as const
    )('refuses construction with %s', (_label, policy) => {
        const clock = new BrowserServerClock(clockConfig, {
            serverBuildSink: () => {},
            nowMonotonicMs: () => 0,
            nowDeviceEpochMs: () => 0,
            fetch: async () => Response.json({ serverPeerId: 'server', serverNowEpochMs: 10_000, build: null })
        });
        expect(() =>
            new BrowserServerClockSession({
                clock,
                timers: createManualTimers(0),
                page: { document: undefined, window: undefined },
                renewalDiagnostics: () => {},
                renewClock: () => clock.refresh(),
                refreshIntervalMs: 20_000,
                ...policy
            })
        ).toThrow();
    });

    it('waits 500, 1000 and 2000 ms between failed acquisition attempts', async () => {
        const timers = createManualTimers(0);
        let now = 0;
        let requests = 0;
        const clock = new BrowserServerClock(clockConfig, {
            serverBuildSink: () => {},
            nowMonotonicMs: () => now,
            nowDeviceEpochMs: () => now,
            fetch: async () => {
                if (++requests <= 3) {
                    now += clockConfig.policy.maxUncertaintyMs;
                }
                return Response.json({ serverPeerId: 'server', serverNowEpochMs: 10_000 + now, build: null });
            }
        });
        const session = new BrowserServerClockSession({
            clock,
            timers,
            page: { document: undefined, window: undefined },
            renewalDiagnostics: () => {},
            renewClock: () => clock.refresh(),
            refreshIntervalMs: 20_000,
            ...productionRetryPolicy
        });
        const starting = session.start();
        for (const [failedRequests, retryAtMs] of [[1, 500], [2, 1_500], [3, 3_500]] as const) {
            await waitUntil(() => requests === failedRequests && timers.pendingCount() === 1);
            await timers.advanceTo(retryAtMs - 1);
            await waitUntil(() => true);
            expect(requests).toBe(failedRequests);
            await timers.advanceTo(retryAtMs);
            await waitUntil(() => requests === failedRequests + 1);
        }
        expect((await starting).right).toBeDefined();
        expect(session.signal.aborted).toBe(false);
        await session.close();
    });

    it.each(
        [
            ['slow', 3],
            ['slow', 4],
            ['timeout', 3],
            ['timeout', 4]
        ] as const
    )('bounds startup recovery after %s samples (%i failures)', async (failure, failedSamples) => {
        let now = 0;
        let requests = 0;
        const clock = new BrowserServerClock(clockConfig, {
            serverBuildSink: () => {},
            nowMonotonicMs: () => now,
            nowDeviceEpochMs: () => now,
            fetch: async (_url, init) => {
                if (++requests <= failedSamples) {
                    if (failure === 'timeout') {
                        return new Promise<Response>((_resolve, reject) => {
                            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
                        });
                    }
                    now += clockConfig.policy.maxUncertaintyMs;
                }
                return Response.json({ serverPeerId: 'server', serverNowEpochMs: 10_000 + now, build: null });
            }
        });
        const timers = createManualTimers(0);
        const session = new BrowserServerClockSession({
            clock,
            timers,
            page: { document: undefined, window: undefined },
            renewalDiagnostics: () => {},
            renewClock: () => clock.refresh(),
            refreshIntervalMs: 1_000,
            ...retryPolicy
        });
        const result = await settleWithManualTimers(timers, session.start());
        expect(requests).toBe(4);
        expect(result.right !== undefined).toBe(failedSamples === 3);
        expect(session.signal.aborted).toBe(failedSamples === 4);
        if (failure === 'slow' && failedSamples === 4) {
            expect((session.signal.reason as Error).message).toBe(
                'Remote clock request exceeds the allowed round-trip time.'
            );
        }
        await session.close();
    });

    it('stops startup recovery at once when the page hides during a backoff wait', async () => {
        const timers = createManualTimers(0);
        const document = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState });
        let now = 0;
        let requests = 0;
        const clock = new BrowserServerClock(clockConfig, {
            serverBuildSink: () => {},
            nowMonotonicMs: () => now,
            nowDeviceEpochMs: () => now,
            fetch: async () => {
                requests += 1;
                now += clockConfig.policy.maxUncertaintyMs;
                return Response.json({ serverPeerId: 'server', serverNowEpochMs: 10_000 + now, build: null });
            }
        });
        const session = new BrowserServerClockSession({
            clock,
            timers,
            page: { document, window: undefined },
            renewalDiagnostics: () => {},
            renewClock: () => clock.refresh(),
            refreshIntervalMs: 1_000,
            ...retryPolicy
        });
        const starting = session.start();
        await waitUntil(() => requests === 1 && timers.pendingCount() === 1);
        document.visibilityState = 'hidden';
        document.dispatchEvent(new Event('visibilitychange'));
        expect((await starting).left?.code).toBe('closed');
        expect(requests).toBe(1);
        expect(timers.pendingCount()).toBe(0);
    });

    it('keeps work time aligned with tighter active calibration and freezes it only for retirement', async () => {
        const timers = createManualTimers(0);
        let monotonicNow = 0;
        const clock = new BrowserServerClock(clockConfig, {
            serverBuildSink: () => {},
            nowMonotonicMs: () => monotonicNow,
            nowDeviceEpochMs: () => monotonicNow,
            fetch: async () => {
                monotonicNow = 20;
                return Response.json({ serverPeerId: 'server', serverNowEpochMs: 10_000, build: null });
            }
        });
        const session = new BrowserServerClockSession({
            clock,
            timers,
            page: { document: undefined, window: undefined },
            renewalDiagnostics: () => {},
            renewClock: () => clock.refresh(),
            refreshIntervalMs: 50,
            ...retryPolicy
        });
        expect(() => session.readWorkEpochMs()).toThrow('No server clock observation.');
        await session.start();
        expect(session.readWorkEpochMs()).toBe(10_021);
        expect(readBrowserServerCreationEpochMs(session)).toBe(9_999);
        await clock.refresh();
        expect(session.readWindow().right?.latestEpochMs).toBe(10_001);
        expect(session.readWorkEpochMs()).toBe(10_001);

        await session.close();
        monotonicNow = 500;
        expect(session.readWindow().left?.code).toBe('closed');
        expect(() => readBrowserServerCreationEpochMs(session)).toThrow('Server clock connection lifetime ended.');
        expect(session.readWorkEpochMs()).toBe(10_001);
    });

    it('answers its last reading after its end only while the last work of the page runs', async () => {
        const clock = new BrowserServerClock(clockConfig, {
            serverBuildSink: () => {},
            nowMonotonicMs: () => 0,
            nowDeviceEpochMs: () => 0,
            fetch: async () => Response.json({ serverPeerId: 'server', serverNowEpochMs: 10_000, build: null })
        });
        const session = new BrowserServerClockSession({
            clock,
            timers: createManualTimers(0),
            page: { document: undefined, window: undefined },
            renewalDiagnostics: () => {},
            renewClock: () => clock.refresh(),
            refreshIntervalMs: 50,
            ...retryPolicy
        });
        await session.start();
        const last = session.readWindow();
        expect(session.keepLastReadingFor(() => undefined)).toBeUndefined();
        const working = Promise.withResolvers<void>();
        await session.close();
        expect(session.readWindow().left?.code).toBe('closed');

        const kept = session.keepLastReadingFor(() => {
            expect(session.readWindow()).toEqual(last);
            return working.promise;
        });
        expect(session.readWindow()).toEqual(last);
        expect(session.keepLastReadingFor(() => undefined)).toBeUndefined();
        expect(session.readWindow()).toEqual(last);
        working.resolve();
        await kept;

        expect(session.readWindow().left?.code).toBe('closed');
        expect(() =>
            session.keepLastReadingFor(() => {
                throw new Error('Nothing was sent.');
            })
        ).toThrow('Nothing was sent.');
        expect(session.readWindow().left?.code).toBe('closed');
    });

    it('bounds creation and expiry at both drift limits while renewal is unavailable', async () => {
        const timers = createManualTimers(0);
        const epoch = 100_000;
        const clock = new BrowserServerClock({
            ...clockConfig,
            policy: { maxUncertaintyMs: 2_000, maxRelativeDriftPpm: 1_000, maxMonotonicErrorMs: 2 }
        }, {
            serverBuildSink: () => {},
            nowMonotonicMs: timers.nowMs,
            nowDeviceEpochMs: timers.nowMs,
            fetch: async () => Response.json({ serverPeerId: 'server', serverNowEpochMs: epoch, build: null })
        });
        const session = new BrowserServerClockSession({
            clock,
            timers,
            page: { document: undefined, window: undefined },
            renewalDiagnostics: () => {},
            refreshIntervalMs: 20_000,
            ...productionRetryPolicy,
            renewClock: () =>
                clock.refresh((signal, nowMonotonicMs) =>
                    readSocketClockSample({
                        readSocket: () => undefined,
                        expectedServerPeerId: 'server',
                        signal,
                        nowMonotonicMs
                    })
                )
        });
        await session.start();
        for (const age of [19_999, 600_000, 994_000]) {
            await timers.advance(age - timers.nowMs());
            expect(readBrowserServerCreationEpochMs(session)).toBeLessThanOrEqual(epoch + age * 0.999);
            expect(readBrowserServerExpiryEpochMs(session)).toBeGreaterThanOrEqual(epoch + age * 1.001);
        }
        await timers.advanceTo(996_000);
        expect(session.readWindow().right).toBeUndefined();
        expect(() => readBrowserServerCreationEpochMs(session)).toThrow();
        expect(() => readBrowserServerExpiryEpochMs(session)).toThrow();
        await session.close();
    });

    it('acquires before returning and refreshes beyond the first sample lifetime', async () => {
        const timers = createManualTimers(0);
        const clock = new BrowserServerClock(clockConfig, {
            serverBuildSink: () => {},
            nowMonotonicMs: timers.nowMs,
            nowDeviceEpochMs: timers.nowMs,
            fetch: async () => Response.json({ serverPeerId: 'server', serverNowEpochMs: 10_000 + timers.nowMs(), build: null })
        });
        const session = new BrowserServerClockSession({
            clock,
            timers,
            page: { document: undefined, window: undefined },
            renewalDiagnostics: () => {},
            renewClock: () => clock.refresh(),
            refreshIntervalMs: 50,
            ...retryPolicy
        });
        expect((await session.start()).right).toEqual({ earliestEpochMs: 9_999, latestEpochMs: 10_001 });
        await timers.advance(1_000);
        expect(clock.readWindow().right).toEqual({ earliestEpochMs: 10_999, latestEpochMs: 11_001 });
        expect(session.signal.aborted).toBe(false);
        await session.close();
        expect(session.signal.aborted).toBe(true);
        expect(timers.pendingCount()).toBe(0);
    });

    it('preserves a valid sample through a temporary failure and ends the lifetime when it expires', async () => {
        const timers = createManualTimers(0);
        let available = true;
        const clock = new BrowserServerClock(driftingClockConfig, {
            serverBuildSink: () => {},
            nowMonotonicMs: timers.nowMs,
            nowDeviceEpochMs: timers.nowMs,
            fetch: async () =>
                available
                    ? Response.json({ serverPeerId: 'server', serverNowEpochMs: 10_000 + timers.nowMs(), build: null })
                    : new Response('', { status: 503 })
        });
        const session = new BrowserServerClockSession({
            clock,
            timers,
            page: { document: undefined, window: undefined },
            renewalDiagnostics: () => {},
            renewClock: () => clock.refresh(),
            refreshIntervalMs: 50,
            ...retryPolicy
        });
        await session.start();
        available = false;
        await timers.advance(100);
        expect(session.signal.aborted).toBe(false);
        expect(clock.readWindow().right).toEqual({ earliestEpochMs: 10_086, latestEpochMs: 10_114 });
        await timers.advance(150);
        expect(session.signal.aborted).toBe(true);
        expect(timers.pendingCount()).toBe(0);
        available = true;
        expect((await session.start()).left?.code).toBe('closed');
        await session.close();
    });

    it.each([[3, 35_000, false], [Number.POSITIVE_INFINITY, 1_000_000, true]] as const)(
        'renews a production-scale clock within its validity after %d slow samples (%i ms), else ends the lifetime',
        async (slowSamples, untilMs, expired) => {
            const timers = createManualTimers(0);
            let requests = 0;
            let spentInRequestsMs = 0;
            const nowMonotonicMs = (): number => timers.nowMs() + spentInRequestsMs;
            const clock = new BrowserServerClock({
                ...clockConfig,
                requestTimeoutMs: 2_000,
                policy: { maxUncertaintyMs: 2_000, maxRelativeDriftPpm: 1_000, maxMonotonicErrorMs: 2 }
            }, {
                serverBuildSink: () => {},
                nowMonotonicMs,
                nowDeviceEpochMs: nowMonotonicMs,
                fetch: async () => {
                    const renewal = requests++;
                    if (renewal >= 1 && renewal <= slowSamples) {
                        // Beyond the 2 s limit with its reading errors, so the sample is an invalid observation.
                        spentInRequestsMs += 1_995;
                    }
                    return Response.json({ serverPeerId: 'server', serverNowEpochMs: 10_000 + nowMonotonicMs(), build: null });
                }
            });
            const session = new BrowserServerClockSession({
                clock,
                timers,
                page: { document: undefined, window: undefined },
                renewalDiagnostics: () => {},
                renewClock: () => clock.refresh(),
                refreshIntervalMs: 15_000,
                ...productionRetryPolicy
            });
            await session.start();
            await timers.advanceTo(untilMs);
            expect(session.signal.aborted).toBe(expired);
            if (!expired) {
                // The acquisition, three slow renewals from 15 s, the fast fourth, and the next renewal 15 s after it.
                expect(requests).toBe(6);
                expect(session.readWindow().right).toBeDefined();
            }
            else {
                expect(timers.pendingCount()).toBe(0);
            }
            await session.close();
        }
    );

    it('states each failed renewal with its code, its measured round trip and the age left', async () => {
        const timers = createManualTimers(0);
        const clock = new BrowserServerClock(driftingClockConfig, {
            serverBuildSink: () => {},
            nowMonotonicMs: timers.nowMs,
            nowDeviceEpochMs: timers.nowMs,
            fetch: async () => Response.json({ serverPeerId: 'server', serverNowEpochMs: 10_000 + timers.nowMs(), build: null })
        });
        const fail = (code: BrowserServerClock.Failure['code']) => async () =>
            Either.ofLeft<BrowserServerClock.Failure, RemoteClockWindow>({ code, cause: new Error(code) });
        const slowSample: BrowserServerClock.Sample = async (_signal, nowMonotonicMs) =>
            Either.ofRight({
                remoteEpochMs: 10_000 + nowMonotonicMs(),
                serverBuild: null,
                requestStartedAtMonotonicMs: nowMonotonicMs() - 60,
                responseReceivedAtMonotonicMs: nowMonotonicMs()
            });
        const renewals = [fail('timeout'), fail('network'), fail('http'), fail('invalid-response'), () => clock.refresh(slowSample)];
        const failures: BrowserServerClockSession.RenewalFailure[] = [];
        const session = new BrowserServerClockSession({
            clock,
            timers,
            page: { document: undefined, window: undefined },
            renewalDiagnostics: (failure) => failures.push(failure),
            renewClock: () => renewals.shift()?.() ?? clock.refresh(),
            refreshIntervalMs: 20,
            retryBackoff: { baseMs: 30, maxMs: 30 },
            acquisitionAttempts: 1
        });
        await session.start();

        await timers.advanceTo(200);

        expect(failures).toEqual([
            { code: 'timeout', remainingAgeMs: 180 },
            { code: 'network', remainingAgeMs: 150 },
            { code: 'http', remainingAgeMs: 120 },
            { code: 'invalid-response', remainingAgeMs: 90 },
            { code: 'invalid-observation', roundTripMs: 60, remainingAgeMs: 60 }
        ]);
        expect(session.signal.aborted).toBe(false);
        await session.close();
    });

    it('states the renewal that found its observation expired with no age left', async () => {
        const timers = createManualTimers(0);
        const clock = new BrowserServerClock(driftingClockConfig, {
            serverBuildSink: () => {},
            nowMonotonicMs: timers.nowMs,
            nowDeviceEpochMs: timers.nowMs,
            fetch: async () =>
                timers.nowMs() === 0
                    ? Response.json({ serverPeerId: 'server', serverNowEpochMs: 10_000, build: null })
                    : new Response('', { status: 503 })
        });
        const failures: BrowserServerClockSession.RenewalFailure[] = [];
        const session = new BrowserServerClockSession({
            clock,
            timers,
            page: { document: undefined, window: undefined },
            renewalDiagnostics: (failure) => failures.push(failure),
            renewClock: () => clock.refresh(),
            refreshIntervalMs: 150,
            retryBackoff: { baseMs: 60, maxMs: 60 },
            acquisitionAttempts: 1
        });
        await session.start();

        await timers.advanceTo(300);

        expect(failures).toEqual([
            { code: 'http', remainingAgeMs: 50 },
            { code: 'http', remainingAgeMs: 0 }
        ]);
        expect((session.signal.reason as Error).message).toBe('Remote clock observation has expired.');
    });

    // A renewal cut off because the lifetime ended is no renewal failure: hiding the page is not a slow clock.
    it('states nothing for a renewal in flight when the lifetime ends', async () => {
        const timers = createManualTimers(0);
        const clock = new BrowserServerClock(clockConfig, {
            serverBuildSink: () => {},
            nowMonotonicMs: timers.nowMs,
            nowDeviceEpochMs: timers.nowMs,
            fetch: async () => Response.json({ serverPeerId: 'server', serverNowEpochMs: 10_000 + timers.nowMs(), build: null })
        });
        const renewal = Promise.withResolvers<Either<BrowserServerClock.Failure, RemoteClockWindow>>();
        const failures: BrowserServerClockSession.RenewalFailure[] = [];
        const session = new BrowserServerClockSession({
            clock,
            timers,
            page: { document: undefined, window: undefined },
            renewalDiagnostics: (failure) => failures.push(failure),
            renewClock: () => renewal.promise,
            refreshIntervalMs: 50,
            ...retryPolicy
        });
        await session.start();
        const renewing = timers.advance(50);

        await session.close(new Error('Browser page suspension invalidated its server clock.'));
        renewal.resolve(Either.ofLeft({ code: 'closed', cause: new Error('Server clock is closed.') }));
        await renewing;

        expect(failures).toEqual([]);
    });

    // An application's own sink is public input: the diagnostic follows the expiry decision, so a throwing sink
    // cannot keep an expired clock alive.
    it('still ends the lifetime at expiry when the renewal sink throws', async () => {
        const timers = createManualTimers(0);
        const clock = new BrowserServerClock(driftingClockConfig, {
            serverBuildSink: () => {},
            nowMonotonicMs: timers.nowMs,
            nowDeviceEpochMs: timers.nowMs,
            fetch: async () =>
                timers.nowMs() === 0
                    ? Response.json({ serverPeerId: 'server', serverNowEpochMs: 10_000, build: null })
                    : new Response('', { status: 503 })
        });
        const session = new BrowserServerClockSession({
            clock,
            timers,
            page: { document: undefined, window: undefined },
            renewalDiagnostics: () => {
                throw new Error('Application sink failed.');
            },
            renewClock: () => clock.refresh(),
            refreshIntervalMs: 150,
            retryBackoff: { baseMs: 60, maxMs: 60 },
            acquisitionAttempts: 1
        });
        await session.start();

        await timers.advanceTo(400);

        expect((session.signal.reason as Error | undefined)?.message).toBe('Remote clock observation has expired.');
        expect(timers.pendingCount()).toBe(0);
    });

    it.each(['visibilitychange', 'freeze', 'pagehide'])('ends the clock lifetime on %s', async (event) => {
        const timers = createManualTimers(0);
        const document = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState });
        const window = new EventTarget();
        const clock = new BrowserServerClock(clockConfig, {
            serverBuildSink: () => {},
            nowMonotonicMs: timers.nowMs,
            nowDeviceEpochMs: timers.nowMs,
            fetch: async () => Response.json({ serverPeerId: 'server', serverNowEpochMs: 10_000, build: null })
        });
        const session = new BrowserServerClockSession({
            clock,
            timers,
            page: { document, window },
            renewalDiagnostics: () => {},
            renewClock: () => clock.refresh(),
            refreshIntervalMs: 50,
            ...retryPolicy
        });
        await session.start();
        document.dispatchEvent(new Event('visibilitychange'));
        expect(session.signal.aborted).toBe(false);
        document.visibilityState = 'hidden';
        (event === 'pagehide' ? window : document).dispatchEvent(new Event(event));
        expect(session.signal.aborted).toBe(true);
        expect(clock.readWindow().left?.code).toBe('closed');
        expect(timers.pendingCount()).toBe(0);
        document.visibilityState = 'visible';
        document.dispatchEvent(new Event('visibilitychange'));
        expect((await session.start()).left?.code).toBe('closed');
        await session.close();
    });

    it('cancels startup promptly when the page hides during an uncooperative fetch', async () => {
        const timers = createManualTimers(0);
        const response = Promise.withResolvers<Response>();
        const document = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState });
        const clock = new BrowserServerClock(clockConfig, {
            serverBuildSink: () => {},
            nowMonotonicMs: timers.nowMs,
            nowDeviceEpochMs: timers.nowMs,
            fetch: () => response.promise
        });
        const session = new BrowserServerClockSession({
            clock,
            timers,
            page: { document, window: undefined },
            renewalDiagnostics: () => {},
            renewClock: () => clock.refresh(),
            refreshIntervalMs: 50,
            ...retryPolicy
        });
        const starting = session.start();
        document.visibilityState = 'hidden';
        document.dispatchEvent(new Event('visibilitychange'));
        expect((await starting).left?.code).toBe('closed');
        expect(session.signal.aborted).toBe(true);
        response.resolve(Response.json({ serverPeerId: 'server', serverNowEpochMs: 10_000, build: null }));
        await session.close();
        expect(timers.pendingCount()).toBe(0);
    });

    it('refuses startup on an already hidden page without requesting server time', async () => {
        const timers = createManualTimers(0);
        const document = Object.assign(new EventTarget(), { visibilityState: 'hidden' as DocumentVisibilityState });
        let requests = 0;
        const clock = new BrowserServerClock(clockConfig, {
            serverBuildSink: () => {},
            nowMonotonicMs: timers.nowMs,
            nowDeviceEpochMs: timers.nowMs,
            fetch: async () => {
                requests += 1;
                return Response.json({ serverPeerId: 'server', serverNowEpochMs: 10_000, build: null });
            }
        });
        const session = new BrowserServerClockSession({
            clock,
            timers,
            page: { document, window: undefined },
            renewalDiagnostics: () => {},
            renewClock: () => clock.refresh(),
            refreshIntervalMs: 50,
            ...retryPolicy
        });
        expect((await session.start()).left?.code).toBe('closed');
        expect(requests).toBe(0);
        expect(session.signal.aborted).toBe(true);
        await session.close();
    });

    it('coalesces startup and owns only one refresh loop', async () => {
        const timers = createManualTimers(0);
        let requests = 0;
        const clock = new BrowserServerClock(clockConfig, {
            serverBuildSink: () => {},
            nowMonotonicMs: timers.nowMs,
            nowDeviceEpochMs: timers.nowMs,
            fetch: async () => {
                requests += 1;
                return Response.json({ serverPeerId: 'server', serverNowEpochMs: 10_000 + timers.nowMs(), build: null });
            }
        });
        const session = new BrowserServerClockSession({
            clock,
            timers,
            page: { document: undefined, window: undefined },
            renewalDiagnostics: () => {},
            renewClock: () => clock.refresh(),
            refreshIntervalMs: 50,
            ...retryPolicy
        });
        await Promise.all([session.start(), session.start()]);
        await session.start();
        expect(requests).toBe(1);
        expect(timers.pendingCount()).toBe(1);
        await timers.advance(50);
        expect(requests).toBe(2);
        expect(timers.pendingCount()).toBe(1);
        await session.close();
    });

    it('ends the lifetime when a consumer discovers expiry between refresh attempts', async () => {
        const timers = createManualTimers(0);
        let monotonicMs = 0;
        const clock = new BrowserServerClock(driftingClockConfig, {
            serverBuildSink: () => {},
            nowMonotonicMs: () => monotonicMs,
            nowDeviceEpochMs: () => monotonicMs,
            fetch: async () => Response.json({ serverPeerId: 'server', serverNowEpochMs: 10_000, build: null })
        });
        const session = new BrowserServerClockSession({
            clock,
            timers,
            page: { document: undefined, window: undefined },
            renewalDiagnostics: () => {},
            renewClock: () => clock.refresh(),
            refreshIntervalMs: 50,
            ...retryPolicy
        });
        await session.start();
        monotonicMs = 201;
        expect(session.readWindow().left?.code).toBe('discontinuity');
        expect(session.signal.aborted).toBe(true);
        expect(timers.pendingCount()).toBe(0);
        await session.close();
    });

    it('cannot return a usable clock when cancellation listeners reenter startup', async () => {
        const timers = createManualTimers(0);
        const clock = new BrowserServerClock(clockConfig, {
            serverBuildSink: () => {},
            nowMonotonicMs: timers.nowMs,
            nowDeviceEpochMs: timers.nowMs,
            fetch: async () => Response.json({ serverPeerId: 'server', serverNowEpochMs: 10_000, build: null })
        });
        const session = new BrowserServerClockSession({
            clock,
            timers,
            page: { document: undefined, window: undefined },
            renewalDiagnostics: () => {},
            renewClock: () => clock.refresh(),
            refreshIntervalMs: 50,
            ...retryPolicy
        });
        await session.start();
        const restarted = Promise.withResolvers<string | undefined>();
        session.signal.addEventListener('abort', () => {
            void session.start().then((result) => restarted.resolve(result.left?.code));
        });
        await session.close();
        expect(await restarted.promise).toBe('closed');
    });
});
