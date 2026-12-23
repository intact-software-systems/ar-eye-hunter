import { describe, expect, it, vi } from 'vitest';

import { BrowserFacadeRuntimeState } from '@shared-web/browser/composition/browser-facade-runtime-state.ts';
import { BrowserTransportRuntime } from '@shared-web/browser/connection/browser-transport-runtime.ts';
import type { BrowserServerClockSession } from '@shared-web/browser/connection/server-clock/browser-server-clock-session.ts';
import type { RallarSessionAuthLifecycle } from '@shared-web/browser/session/session-auth-lifecycle.ts';
import { createRallarSessionConnectionOperations } from '@shared-web/browser/session/session-connection-operations.ts';
import { createRallarGameMatchClock } from '@shared-web/game/match/rallar-game-match-clock.ts';
import { readSession } from '@shared/api/auth.ts';
import { Either } from '@shared/resilience/Either.ts';
import { computeRemoteClockWindow, type RemoteClockObservation, type RemoteClockWindow } from '@shared/resilience/remote-clock.ts';

import { createDefaultApiMiddlewareTestDouble } from './api-middleware-test-double.ts';
import { QUIET_PAGE_RELOAD } from './page-reload/page-reload-fixtures.ts';

const SERVER_START_EPOCH_MS = 1_800_000_000_000;
const POLICY = { maxRoundTripMs: 500, maxAgeMs: 30_000, maxRelativeDriftPpm: 1_000, maxMonotonicErrorMs: 2 };

describe('createRallarGameMatchClock', () => {
    it('reads the device clock until the first server reading, then the server time', () => {
        const page = createPage({ deviceAheadMs: 20_000 });
        page.advance(1_000);
        expect(page.errorMs()).toBe(20_000);

        page.observe({ roundTripMs: 40 });

        expect(page.errorMs()).toBeGreaterThanOrEqual(0);
        expect(page.errorMs()).toBeLessThanOrEqual(50);
    });

    it('ignores a device clock that is changed while the match runs', () => {
        const page = createPage({ deviceAheadMs: 0 });
        page.observe({ roundTripMs: 40 });
        const before = page.errorMs();

        page.moveDeviceClock(-20_000);

        expect(page.errorMs()).toBe(before);
    });

    it('keeps the closest of the readings it has had', () => {
        const page = createPage({ deviceAheadMs: 0 });
        page.observe({ roundTripMs: 40 });
        expect(page.errorMs()).toBeLessThanOrEqual(50);
        page.advance(1_000);
        page.observe({ roundTripMs: 400 });

        expect(page.errorMs()).toBeLessThanOrEqual(50);
    });

    it('runs on without a server reading and takes the next one without a visible step', () => {
        const page = createPage({ deviceAheadMs: -20_000 });
        page.observe({ roundTripMs: 40 });
        const before = page.errorMs();

        page.loseServerTime();
        page.advance(60_000);
        expect(page.errorMs()).toBe(before);

        page.observe({ roundTripMs: 40 });
        expect(Math.abs(page.errorMs() - before)).toBeLessThanOrEqual(50);
    });

    it('stands still rather than running backwards when a closer reading arrives', () => {
        const page = createPage({ deviceAheadMs: 0 });
        page.observe({ roundTripMs: 400 });
        const before = page.now();

        page.observe({ roundTripMs: 40 });
        expect(page.now()).toBe(before);

        page.advance(400);
        expect(page.errorMs()).toBeLessThanOrEqual(50);
    });

    it('catches up in one step after a sleep that stopped the monotonic clock', () => {
        const page = createPage({ deviceAheadMs: 0 });
        page.observe({ roundTripMs: 40 });
        expect(page.errorMs()).toBeLessThanOrEqual(50);
        page.loseServerTime();
        page.sleep(300_000);
        expect(page.errorMs()).toBeLessThan(-299_000);

        page.observe({ roundTripMs: 40 });

        expect(page.errorMs()).toBeGreaterThanOrEqual(0);
        expect(page.errorMs()).toBeLessThanOrEqual(50);
    });
});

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
            computeRemoteClockWindow({ observation: page.observation, policy: POLICY, nowMonotonicMs: page.monotonicMs }).right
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
        close: () => Promise.resolve()
    };
    vi.spyOn(transportRuntime, 'readMiddleware').mockReturnValue(createDefaultApiMiddlewareTestDouble({ serverTime }));
    return createRallarSessionConnectionOperations({
        connectionRuntime: new BrowserFacadeRuntimeState(transportRuntime),
        transportRuntime,
        authLifecycle: {} as RallarSessionAuthLifecycle
    });
}
