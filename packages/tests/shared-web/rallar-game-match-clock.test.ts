import { describe, expect, it, vi } from 'vitest';

import { BrowserFacadeRuntimeState } from '@shared-web/browser/composition/browser-facade-runtime-state.ts';
import { BrowserTransportRuntime } from '@shared-web/browser/connection/browser-transport-runtime.ts';
import type { BrowserServerClockSession } from '@shared-web/browser/connection/server-clock/browser-server-clock-session.ts';
import { BROWSER_SERVER_CLOCK_DEFAULTS } from '@shared-web/browser/connection/server-clock/start-default-browser-server-clock-session.ts';
import type { RallarSessionAuthLifecycle } from '@shared-web/browser/session/session-auth-lifecycle.ts';
import { createRallarSessionConnectionOperations } from '@shared-web/browser/session/session-connection-operations.ts';
import { createRallarGameMatchClock } from '@shared-web/game/match/rallar-game-match-clock.ts';
import { readSession } from '@shared/api/auth.ts';
import { Either } from '@shared/resilience/Either.ts';
import { computeRemoteClockWindow, type RemoteClockObservation, type RemoteClockWindow } from '@shared/resilience/remote-clock.ts';

import { createDefaultApiMiddlewareTestDouble } from './api-middleware-test-double.ts';
import { QUIET_PAGE_RELOAD } from './page-reload/page-reload-fixtures.ts';

const SERVER_START_EPOCH_MS = 1_800_000_000_000;
const { policy: POLICY } = BROWSER_SERVER_CLOCK_DEFAULTS;
/** About the slowest answer a page takes a reading from: the errors and the rounding widen it by a few ms more. */
const SLOWEST_ROUND_TRIP_MS = POLICY.maxUncertaintyMs - 10;
const QUICK_ROUND_TRIP_MS = SLOWEST_ROUND_TRIP_MS / 10;
const SLOW_ROUND_TRIP_MS = SLOWEST_ROUND_TRIP_MS * 0.8;
const SLEEP_MS = 60_000;
const OUTAGE_MS = 60_000;
/** How far a page's clock can run from the server's between two readings that far apart. */
const OUTAGE_DRIFT_MS = OUTAGE_MS * POLICY.maxRelativeDriftPpm / 1_000_000;

describe('createRallarGameMatchClock', () => {
    it('reads the device clock until the first server reading, then the server time', () => {
        const page = createPage({ deviceAheadMs: 20_000 });
        page.advance(1_000);
        expect(page.errorMs()).toBe(20_000);

        page.observe({ roundTripMs: QUICK_ROUND_TRIP_MS });

        expect(page.errorMs()).toBeGreaterThanOrEqual(0);
        expect(page.errorMs()).toBeLessThanOrEqual(toWidestErrorMs(QUICK_ROUND_TRIP_MS));
    });

    it('ignores a device clock that is changed while the match runs', () => {
        const page = createPage({ deviceAheadMs: 0 });
        page.observe({ roundTripMs: QUICK_ROUND_TRIP_MS });
        const before = page.errorMs();

        page.moveDeviceClock(-20_000);

        expect(page.errorMs()).toBe(before);
    });

    it('keeps the closest of the readings it has had', () => {
        const page = createPage({ deviceAheadMs: 0 });
        page.observe({ roundTripMs: QUICK_ROUND_TRIP_MS });
        expect(page.errorMs()).toBeLessThanOrEqual(toWidestErrorMs(QUICK_ROUND_TRIP_MS));
        page.advance(1_000);
        page.observe({ roundTripMs: SLOW_ROUND_TRIP_MS });

        expect(page.errorMs()).toBeLessThanOrEqual(toWidestErrorMs(QUICK_ROUND_TRIP_MS));
    });

    it('runs on without a server reading and takes the next one without a visible step', () => {
        const page = createPage({ deviceAheadMs: -20_000 });
        page.observe({ roundTripMs: QUICK_ROUND_TRIP_MS });
        const before = page.errorMs();

        page.loseServerTime();
        page.advance(OUTAGE_MS);
        expect(page.errorMs()).toBe(before);

        page.observe({ roundTripMs: QUICK_ROUND_TRIP_MS });
        expect(Math.abs(page.errorMs() - before)).toBeLessThanOrEqual(toWidestErrorMs(QUICK_ROUND_TRIP_MS));
    });

    it('stands still rather than running backwards when a closer reading arrives', () => {
        const page = createPage({ deviceAheadMs: 0 });
        page.observe({ roundTripMs: SLOW_ROUND_TRIP_MS });
        const before = page.now();

        page.observe({ roundTripMs: QUICK_ROUND_TRIP_MS });
        expect(page.now()).toBe(before);

        page.advance(SLOW_ROUND_TRIP_MS);
        expect(page.errorMs()).toBeLessThanOrEqual(toWidestErrorMs(QUICK_ROUND_TRIP_MS));
    });

    it('steps on at once when the first reading after an outage finds the server ahead', () => {
        const page = createPage({ deviceAheadMs: 0 });
        page.observe({ roundTripMs: QUICK_ROUND_TRIP_MS });
        const before = page.errorMs();
        page.loseServerTime();
        page.advance(OUTAGE_MS);
        page.driftFromServer(-10 * OUTAGE_DRIFT_MS);
        const held = page.now();

        page.observe({ roundTripMs: SLOWEST_ROUND_TRIP_MS });

        const stepMs = page.now() - held;
        expect(stepMs).toBeGreaterThanOrEqual(10 * OUTAGE_DRIFT_MS - before);
        expect(stepMs).toBeLessThanOrEqual(10 * OUTAGE_DRIFT_MS + toWidestErrorMs(SLOWEST_ROUND_TRIP_MS));
        expect(page.errorMs()).toBeLessThanOrEqual(toWidestErrorMs(SLOWEST_ROUND_TRIP_MS));
    });

    it('stands still for the difference when the first reading after an outage finds the server behind', () => {
        const page = createPage({ deviceAheadMs: 0 });
        page.observe({ roundTripMs: SLOWEST_ROUND_TRIP_MS });
        expect(page.errorMs()).toBeGreaterThanOrEqual(SLOWEST_ROUND_TRIP_MS);
        page.loseServerTime();
        page.advance(OUTAGE_MS);
        page.driftFromServer(OUTAGE_DRIFT_MS);
        const held = page.now();

        page.observe({ roundTripMs: QUICK_ROUND_TRIP_MS });

        expect(page.now()).toBe(held);
        // The widest stand is a whole reading's error and the drift; the closer reading is never earlier than the server.
        const widestStandMs = toWidestErrorMs(SLOWEST_ROUND_TRIP_MS) + OUTAGE_DRIFT_MS;
        page.advance(SLOWEST_ROUND_TRIP_MS - QUICK_ROUND_TRIP_MS - 1);
        expect(page.now()).toBe(held);
        page.advance(widestStandMs - (SLOWEST_ROUND_TRIP_MS - QUICK_ROUND_TRIP_MS - 1) + 1);
        expect(page.now()).toBeGreaterThan(held);
        expect(page.errorMs()).toBeGreaterThanOrEqual(0);
        expect(page.errorMs()).toBeLessThanOrEqual(toWidestErrorMs(QUICK_ROUND_TRIP_MS) + 1);
    });

    // The facade alone says how long it answers from a reading taken before the sleep; until then nothing shows the sleep.
    it('is behind by a sleep that stopped the monotonic clock until the next reading, which puts it right at once', () => {
        const page = createPage({ deviceAheadMs: 0 });
        page.observe({ roundTripMs: QUICK_ROUND_TRIP_MS });
        const before = page.errorMs();

        page.sleep(SLEEP_MS);
        expect(page.errorMs()).toBe(before - SLEEP_MS);
        page.loseServerTime();
        expect(page.errorMs()).toBe(before - SLEEP_MS);

        page.observe({ roundTripMs: QUICK_ROUND_TRIP_MS });
        expect(page.errorMs()).toBeGreaterThanOrEqual(0);
        expect(page.errorMs()).toBeLessThanOrEqual(toWidestErrorMs(QUICK_ROUND_TRIP_MS));
    });
});

/** How late a fresh reading can show the server's time: its whole round trip, the two readings' errors and the rounding. */
function toWidestErrorMs(roundTripMs: number): number {
    const intervalErrorMs = 2 * POLICY.maxMonotonicErrorMs;
    return Math.ceil((roundTripMs + intervalErrorMs) * (1 + POLICY.maxRelativeDriftPpm / 1_000_000) + 1);
}

interface PageClocks {
    serverEpochMs: number;
    monotonicMs: number;
    deviceAheadMs: number;
    observation: RemoteClockObservation | undefined;
}

/** A page with its three clocks: the server's true time, the device's wall clock and the device's monotonic clock. */
function createPage(input: { readonly deviceAheadMs: number; }) {
    const page: PageClocks = {
        serverEpochMs: SERVER_START_EPOCH_MS,
        monotonicMs: 10_000,
        deviceAheadMs: input.deviceAheadMs,
        observation: undefined
    };
    const clock = createRallarGameMatchClock({
        server: createServerClock(() =>
            page.observation &&
            computeRemoteClockWindow({
                observation: page.observation,
                policy: POLICY,
                nowMonotonicMs: page.monotonicMs,
                unmeasuredElapsedMs: 0
            }).right
        ),
        nowMonotonicMs: () => page.monotonicMs,
        nowDeviceEpochMs: () => page.serverEpochMs + page.deviceAheadMs
    });
    return {
        now: () => clock.nowEpochMs(),
        errorMs: () => clock.nowEpochMs() - page.serverEpochMs,
        advance: (elapsedMs: number) => {
            page.serverEpochMs += elapsedMs;
            page.monotonicMs += elapsedMs;
        },
        sleep: (elapsedMs: number) => {
            page.serverEpochMs += elapsedMs;
        },
        /** The device's monotonic clock has run this much more than the server's; less for a negative one. */
        driftFromServer: (byMs: number) => {
            page.serverEpochMs -= byMs;
        },
        moveDeviceClock: (byMs: number) => {
            page.deviceAheadMs += byMs;
        },
        /** An answer that came straight back after `roundTripMs` on the way there: the widest error for its round trip. */
        observe: ({ roundTripMs }: { readonly roundTripMs: number; }) => {
            page.observation = {
                remoteEpochMs: page.serverEpochMs,
                requestStartedAtMonotonicMs: page.monotonicMs - roundTripMs,
                responseReceivedAtMonotonicMs: page.monotonicMs
            };
        },
        loseServerTime: () => {
            page.observation = undefined;
        }
    };
}

function createServerClock(readWindow: () => RemoteClockWindow | undefined) {
    const transportRuntime = new BrowserTransportRuntime({
        openSessionChannelPort: () => undefined,
        pageReload: QUIET_PAGE_RELOAD,
        readSession
    });
    const serverTime: BrowserServerClockSession.Port = {
        signal: new AbortController().signal,
        readWindow: () => {
            const window = readWindow();
            return window ? Either.ofRight(window) : Either.ofLeft({ code: 'closed', cause: new Error('No reading.') });
        },
        readWorkEpochMs: () => 0,
        keepLastReadingFor: (work) => work(),
        close: () => Promise.resolve()
    };
    vi.spyOn(transportRuntime, 'readMiddleware').mockReturnValue(createDefaultApiMiddlewareTestDouble({ serverTime }));
    return createRallarSessionConnectionOperations({
        connectionRuntime: new BrowserFacadeRuntimeState(transportRuntime),
        transportRuntime,
        authLifecycle: {} as RallarSessionAuthLifecycle
    });
}
