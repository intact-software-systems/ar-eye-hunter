import { readBrowserPageLifecycle } from '@shared-web/browser/al-runtime/browser-page-lifecycle-flush.ts';
import { createDefaultBackgroundTimers } from '@shared/resilience/timers.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { BrowserServerClockSession } from './browser-server-clock-session.ts';
import { BrowserServerClock } from './browser-server-clock.ts';

import { readSocketClockSample, type ReadSocketClockSampleInput } from './read-socket-clock-sample.ts';

export interface StartDefaultBrowserServerClockSessionInput {
    readonly baseUrl: string;
    readonly serverPeerId: string;
    readonly readSocket: ReadSocketClockSampleInput['readSocket'];
    readonly signal: AbortSignal | undefined;
    readonly renewalDiagnostics: BrowserServerClockSession.RenewalFailureSink;
    readonly serverBuildSink: BrowserServerClock.Dependencies['serverBuildSink'];
}

/** A connection is usable only within these explicit clock-rate and monotonic precision assumptions. */
const BROWSER_SERVER_CLOCK_DEFAULTS = {
    requestTimeoutMs: 2_000,
    policy: {
        maxRoundTripMs: 500,
        maxAgeMs: 30_000,
        maxRelativeDriftPpm: 1_000,
        maxMonotonicErrorMs: 2
    }
} satisfies Omit<BrowserServerClock.Config, 'baseUrl' | 'expectedServerPeerId'>;

export async function startDefaultBrowserServerClockSession(
    input: StartDefaultBrowserServerClockSessionInput
): Promise<BrowserServerClockSession> {
    input.signal?.throwIfAborted();
    const session = createDefaultBrowserServerClockSession(input);
    const signal = input.signal;
    if (signal) {
        const cancel = (): void => {
            void session.close(toError(signal.reason));
        };
        signal.addEventListener('abort', cancel, { once: true });
        session.signal.addEventListener('abort', () => signal.removeEventListener('abort', cancel), { once: true });
    }
    try {
        const acquired = await session.start();
        session.signal.throwIfAborted();
        if (acquired.left !== undefined) {
            throw acquired.left.cause;
        }
        return session;
    }
    catch (caught) {
        await session.close(toError(caught));
        throw caught;
    }
}

function createDefaultBrowserServerClockSession(
    input: StartDefaultBrowserServerClockSessionInput
): BrowserServerClockSession {
    const clock = new BrowserServerClock({
        ...BROWSER_SERVER_CLOCK_DEFAULTS,
        baseUrl: input.baseUrl,
        expectedServerPeerId: input.serverPeerId
    }, {
        fetch: globalThis.fetch.bind(globalThis),
        nowMonotonicMs: () => globalThis.performance.now(),
        serverBuildSink: input.serverBuildSink
    });
    return new BrowserServerClockSession({
        clock,
        page: readBrowserPageLifecycle(),
        timers: createDefaultBackgroundTimers(),
        // Renewing at half the maximum age leaves 15 s of validity for a delayed timer and the timed-out or imprecise
        // renewals this backoff retries before the observation expires; a page starved for longer still loses its clock.
        refreshIntervalMs: BROWSER_SERVER_CLOCK_DEFAULTS.policy.maxAgeMs / 2,
        retryBackoff: { baseMs: 500, maxMs: 2_000 },
        acquisitionAttempts: 4,
        renewalDiagnostics: input.renewalDiagnostics,
        // While the socket is not open, as between a drop and its reconnect, the clock is renewed over HTTP.
        renewClock: () =>
            input.readSocket()?.readyState === 1
                ? clock.refresh((signal, nowMonotonicMs) =>
                    readSocketClockSample({
                        readSocket: input.readSocket,
                        expectedServerPeerId: input.serverPeerId,
                        signal,
                        nowMonotonicMs
                    })
                )
                : clock.refresh()
    });
}
