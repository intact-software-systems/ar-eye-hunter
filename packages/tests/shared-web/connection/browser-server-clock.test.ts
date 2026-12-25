import { afterEach, describe, expect, it, vi } from 'vitest';

import { BrowserServerClock } from '@shared-web/browser/connection/server-clock/browser-server-clock.ts';
import type { PlatformBuild } from '@shared/api/api-config.ts';
import { CommandTimedOutError } from '@shared/cache/Command.ts';

const configuration = {
    baseUrl: 'https://api.example.test',
    expectedServerPeerId: 'server-a',
    requestTimeoutMs: 100,
    policy: { maxUncertaintyMs: 102, maxRelativeDriftPpm: 0, maxMonotonicErrorMs: 0 },
    maxEntryUncertaintyMs: 102
};
/** An instant answer, 2 ms wide, reaches the 102 ms limit after 1000 ms: 5% drift each way. */
const driftingConfiguration = {
    ...configuration,
    policy: { ...configuration.policy, maxRelativeDriftPpm: 50_000 }
};

afterEach(() => vi.useRealTimers());

describe('browser server clock lifetime', () => {
    it('has no local-clock fallback, advances monotonically, and refreshes its observation', async () => {
        let now = 100;
        let remote = 10_000;
        const clock = new BrowserServerClock(configuration, {
            serverBuildSink: () => {},
            nowMonotonicMs: () => now,
            nowDeviceEpochMs: () => now,
            fetch: async () => {
                now += 20;
                return Response.json({ serverPeerId: 'server-a', serverNowEpochMs: remote, build: null });
            }
        });
        expect(clock.readWindow().left?.code).toBe('unavailable');
        expect((await clock.refresh()).right).toEqual({ earliestEpochMs: 9_999, latestEpochMs: 10_021 });
        now = 170;
        expect(clock.readWindow().right).toEqual({ earliestEpochMs: 10_049, latestEpochMs: 10_071 });
        remote = 10_070;
        expect((await clock.refresh()).right).toEqual({ earliestEpochMs: 10_069, latestEpochMs: 10_091 });
        await clock.close();
    });

    it('keeps a still-valid sample through a failed refresh but latches loss of continuity at expiry', async () => {
        let now = 100;
        let available = true;
        const clock = new BrowserServerClock(driftingConfiguration, {
            serverBuildSink: () => {},
            nowMonotonicMs: () => now,
            nowDeviceEpochMs: () => now,
            fetch: async () =>
                available
                    ? Response.json({ serverPeerId: 'server-a', serverNowEpochMs: 10_000, build: null })
                    : new Response('', { status: 503 })
        });
        await clock.refresh();
        available = false;
        now = 200;
        expect((await clock.refresh()).left?.code).toBe('http');
        expect(clock.readWindow().right).toEqual({ earliestEpochMs: 10_094, latestEpochMs: 10_106 });
        now = 1_101;
        expect(clock.readWindow().left?.code).toBe('discontinuity');
        available = true;
        expect((await clock.refresh()).left?.code).toBe('discontinuity');
        clock.invalidate();
        expect((await clock.refresh()).right).toEqual({ earliestEpochMs: 9_999, latestEpochMs: 10_001 });
        await clock.close();
    });

    it('coalesces concurrent refresh requests at the HTTP boundary', async () => {
        let requests = 0;
        const response = Promise.withResolvers<Response>();
        const clock = new BrowserServerClock(configuration, {
            serverBuildSink: () => {},
            nowMonotonicMs: () => 100,
            nowDeviceEpochMs: () => 100,
            fetch: () => {
                requests += 1;
                return response.promise;
            }
        });
        const first = clock.refresh();
        const second = clock.refresh();
        response.resolve(Response.json({ serverPeerId: 'server-a', serverNowEpochMs: 10_000, build: null }));
        expect((await first).right).toEqual({ earliestEpochMs: 9_999, latestEpochMs: 10_001 });
        expect((await second).right).toEqual({ earliestEpochMs: 9_999, latestEpochMs: 10_001 });
        expect(requests).toBe(1);
        await clock.close();
    });

    it('bounds a stalled fetch even when the transport ignores cancellation', async () => {
        vi.useFakeTimers();
        const response = Promise.withResolvers<Response>();
        const clock = new BrowserServerClock(configuration, {
            serverBuildSink: () => {},
            nowMonotonicMs: () => 100,
            nowDeviceEpochMs: () => 100,
            fetch: () => response.promise
        });
        const attempt = clock.refresh();
        await vi.advanceTimersByTimeAsync(100);
        expect((await attempt).left).toMatchObject({ code: 'timeout', cause: expect.any(CommandTimedOutError) });
        response.resolve(Response.json({ serverPeerId: 'server-a', serverNowEpochMs: 10_000, build: null }));
        await vi.runAllTimersAsync();
        expect(clock.readWindow().left?.code).toBe('unavailable');
        await clock.close();
    });

    it('fences invalidated requests without aborting or overwriting the next acquisition', async () => {
        const response = Promise.withResolvers<Response>();
        const requestSignals: (AbortSignal | null | undefined)[] = [];
        const clock = new BrowserServerClock(configuration, {
            serverBuildSink: () => {},
            nowMonotonicMs: () => 100,
            nowDeviceEpochMs: () => 100,
            fetch: (_url, options) => {
                requestSignals.push(options?.signal);
                return requestSignals.length === 1 ? response.promise : Promise.resolve(
                    Response.json({ serverPeerId: 'server-a', serverNowEpochMs: 20_000, build: null })
                );
            }
        });
        const obsolete = clock.refresh();
        clock.invalidate();
        const fresh = clock.refresh();
        expect((await obsolete).left?.code).toBe('invalidated');
        expect((await fresh).right).toEqual({ earliestEpochMs: 19_999, latestEpochMs: 20_001 });
        response.resolve(Response.json({ serverPeerId: 'server-a', serverNowEpochMs: 10_000, build: null }));
        await response.promise;
        expect(requestSignals[0]?.aborted).toBe(true);
        expect(requestSignals[1]?.aborted).toBe(false);
        expect(clock.readWindow().right).toEqual({ earliestEpochMs: 19_999, latestEpochMs: 20_001 });
        await clock.close();
    });

    it('closes promptly with an uncooperative request and cannot reopen', async () => {
        const response = Promise.withResolvers<Response>();
        const clock = new BrowserServerClock(configuration, {
            serverBuildSink: () => {},
            nowMonotonicMs: () => 100,
            nowDeviceEpochMs: () => 100,
            fetch: () => response.promise
        });
        const attempt = clock.refresh();
        await clock.close();
        expect((await attempt).left?.code).toBe('closed');
        clock.invalidate();
        expect((await clock.refresh()).left?.code).toBe('closed');
        expect(clock.readWindow().left?.code).toBe('closed');
        response.resolve(Response.json({ serverPeerId: 'server-a', serverNowEpochMs: 10_000, build: null }));
    });

    it.each([9_000, 11_000])('requires explicit recovery after a server clock step to %i', async (remote) => {
        let serverNow = 10_000;
        const clock = new BrowserServerClock(configuration, {
            serverBuildSink: () => {},
            nowMonotonicMs: () => 100,
            nowDeviceEpochMs: () => 100,
            fetch: async () => Response.json({ serverPeerId: 'server-a', serverNowEpochMs: serverNow, build: null })
        });
        await clock.refresh();
        serverNow = remote;
        expect((await clock.refresh()).left?.code).toBe('discontinuity');
        expect(clock.readWindow().left?.code).toBe('discontinuity');
        serverNow = 10_000;
        expect((await clock.refresh()).left?.code).toBe('discontinuity');
        await clock.close();
    });

    it('ends the clock on an answer that overlaps one earlier answer but not what both allow', async () => {
        let now = 100;
        let remote = 10_000;
        const clock = new BrowserServerClock(configuration, {
            serverBuildSink: () => {},
            nowMonotonicMs: () => now,
            nowDeviceEpochMs: () => now,
            fetch: async () => {
                now += 100;
                return Response.json({ serverPeerId: 'server-a', serverNowEpochMs: remote, build: null });
            }
        });
        expect((await clock.refresh()).right).toEqual({ earliestEpochMs: 9_999, latestEpochMs: 10_101 });
        remote = 10_010;
        expect((await clock.refresh()).right).toEqual({ earliestEpochMs: 10_099, latestEpochMs: 10_111 });
        // By then the second answer alone allows 10 109 to 10 211, and both together 10 199 to 10 211.
        remote = 10_090;
        expect((await clock.refresh()).left?.code).toBe('discontinuity');
        expect(clock.readWindow().left?.code).toBe('discontinuity');
        await clock.close();
    });

    it('notices a sleep during a request after the device time was set back', async () => {
        let deviceEpochMs = 1_000_000;
        const response = Promise.withResolvers<Response>();
        const clock = new BrowserServerClock(configuration, {
            serverBuildSink: () => {},
            nowMonotonicMs: () => 100,
            nowDeviceEpochMs: () => deviceEpochMs,
            fetch: () => response.promise
        });
        const attempt = clock.refresh();
        deviceEpochMs -= 500_000;
        clock.readWindow();
        deviceEpochMs += 1_000;
        response.resolve(Response.json({ serverPeerId: 'server-a', serverNowEpochMs: 10_000, build: null }));

        expect((await attempt).left?.code).toBe('invalid-observation');
        await clock.close();
    });

    it('does not add up the rounding noise between the device clocks', async () => {
        let deviceEpochMs = 1_000;
        const clock = new BrowserServerClock(configuration, {
            serverBuildSink: () => {},
            nowMonotonicMs: () => 100,
            nowDeviceEpochMs: () => deviceEpochMs,
            fetch: async () => Response.json({ serverPeerId: 'server-a', serverNowEpochMs: 10_000, build: null })
        });
        await clock.refresh();
        for (let read = 0; read < 1_000; read += 1) {
            deviceEpochMs = read % 2 === 0 ? 1_001 : 1_000;
            expect(clock.readWindow().right?.latestEpochMs).toBe(10_002);
        }
        await clock.close();
    });

    it('returns no window wider than the limit, and then no age left, after a sleep of any length', async () => {
        const { policy } = driftingConfiguration;
        const outcomes = new Set<string>();
        for (let sleptMs = 0; sleptMs <= policy.maxUncertaintyMs; sleptMs += 0.3) {
            let now = 100.4;
            let deviceEpochMs = 1_000;
            const clock = new BrowserServerClock(driftingConfiguration, {
                serverBuildSink: () => {},
                nowMonotonicMs: () => now,
                nowDeviceEpochMs: () => deviceEpochMs,
                fetch: async () => Response.json({ serverPeerId: 'server-a', serverNowEpochMs: 10_000, build: null })
            });
            await clock.refresh();
            now += 37.3;
            deviceEpochMs += 37.3 + sleptMs;

            const remainingAgeMs = clock.readRemainingAgeMs();
            const window = clock.readWindow().right;
            outcomes.add(window === undefined ? 'refused' : 'returned');
            if (window === undefined) {
                expect(remainingAgeMs).toBe(0);
            }
            else {
                expect(window.latestEpochMs - window.earliestEpochMs).toBeLessThanOrEqual(policy.maxUncertaintyMs);
            }
            await clock.close();
        }
        expect(outcomes).toEqual(new Set(['returned', 'refused']));
    });

    it('tells the build sink only the builds of observations it adopts', async () => {
        const adopted = { id: 'a'.repeat(40), committedAtEpochMs: 1_000 };
        const refused = { id: 'b'.repeat(40), committedAtEpochMs: 2_000 };
        let reply = { serverPeerId: 'server-a', serverNowEpochMs: 10_000, build: adopted };
        const heard: (PlatformBuild | null)[] = [];
        const clock = new BrowserServerClock(configuration, {
            serverBuildSink: (build) => heard.push(build),
            nowMonotonicMs: () => 100,
            nowDeviceEpochMs: () => 100,
            fetch: async () => Response.json(reply)
        });
        await clock.refresh();
        reply = { serverPeerId: 'server-a', serverNowEpochMs: 11_000, build: refused };
        expect((await clock.refresh()).left?.code).toBe('discontinuity');

        expect(heard).toEqual([adopted]);
        await clock.close();
    });

    it('does not revive an observation after the monotonic clock rolls backwards', async () => {
        let now = 100;
        const clock = new BrowserServerClock(configuration, {
            serverBuildSink: () => {},
            nowMonotonicMs: () => now,
            nowDeviceEpochMs: () => now,
            fetch: async () => Response.json({ serverPeerId: 'server-a', serverNowEpochMs: 10_000, build: null })
        });
        await clock.refresh();
        now = 200;
        expect(clock.readWindow().right).toEqual({ earliestEpochMs: 10_099, latestEpochMs: 10_101 });
        now = 199;
        expect(clock.readWindow().left?.code).toBe('discontinuity');
        now = 201;
        expect(clock.readWindow().left?.code).toBe('discontinuity');
        await clock.close();
    });

    it('rejects a refresh after sample expiry even when no consumer read the expired sample', async () => {
        let now = 100;
        let serverNow = 10_000;
        const clock = new BrowserServerClock(driftingConfiguration, {
            serverBuildSink: () => {},
            nowMonotonicMs: () => now,
            nowDeviceEpochMs: () => now,
            fetch: async () => Response.json({ serverPeerId: 'server-a', serverNowEpochMs: serverNow, build: null })
        });
        await clock.refresh();
        now = 1_101;
        serverNow = 11_001;
        expect((await clock.refresh()).left?.code).toBe('discontinuity');
        expect(clock.readWindow().left?.code).toBe('discontinuity');
        await clock.close();
    });

    it.each([199, 205])('latches rollback during a refresh ending at %i', async (rolledBack) => {
        let now = 100;
        let rollback = false;
        const clock = new BrowserServerClock(configuration, {
            serverBuildSink: () => {},
            nowMonotonicMs: () => now,
            nowDeviceEpochMs: () => now,
            fetch: async () => {
                if (rollback) {
                    now = rolledBack;
                }
                return Response.json({ serverPeerId: 'server-a', serverNowEpochMs: 10_000, build: null });
            }
        });
        await clock.refresh();
        now = 200;
        expect(clock.readWindow().right).toBeDefined();
        now = 210;
        rollback = true;
        expect((await clock.refresh()).left?.code).toBe('discontinuity');
        now = 211;
        expect(clock.readWindow().left?.code).toBe('discontinuity');
        await clock.close();
    });

    it.each([true, false])('latches rollback at request start even when the response succeeds: %s', async (succeeds) => {
        let now = 100;
        let refreshing = false;
        const clock = new BrowserServerClock(configuration, {
            serverBuildSink: () => {},
            nowMonotonicMs: () => now,
            nowDeviceEpochMs: () => now,
            fetch: async () => {
                if (refreshing) {
                    now = 201;
                    return succeeds
                        ? Response.json({ serverPeerId: 'server-a', serverNowEpochMs: 10_100, build: null })
                        : new Response('', { status: 503 });
                }
                return Response.json({ serverPeerId: 'server-a', serverNowEpochMs: 10_000, build: null });
            }
        });
        await clock.refresh();
        now = 200;
        expect(clock.readWindow().right).toBeDefined();
        now = 199;
        refreshing = true;
        await clock.refresh();
        expect(clock.readWindow().left?.code).toBe('discontinuity');
        await clock.close();
    });

    it('preserves a replacement acquisition when invalidation reenters from fetch', async () => {
        let replace = true;
        const requests = new EventTarget();
        const replacement = Promise.withResolvers<void>();
        const fetch: typeof globalThis.fetch = async () => {
            if (replace) {
                replace = false;
                requests.dispatchEvent(new Event('request'));
                return Response.json({ serverPeerId: 'server-a', serverNowEpochMs: 10_000, build: null });
            }
            return Response.json({ serverPeerId: 'server-a', serverNowEpochMs: 20_000, build: null });
        };
        const clock = new BrowserServerClock(configuration, { serverBuildSink: () => {}, nowMonotonicMs: () => 100, nowDeviceEpochMs: () => 100, fetch });
        requests.addEventListener('request', () => {
            clock.invalidate();
            void clock.refresh().then(() => replacement.resolve());
        }, { once: true });
        expect((await clock.refresh()).left?.code).toBe('invalidated');
        await replacement.promise;
        expect(clock.readWindow().right).toEqual({ earliestEpochMs: 19_999, latestEpochMs: 20_001 });
        await clock.close();
    });
});
