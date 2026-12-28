import { readBrowserPageLifecycle } from '@shared-web/browser/al-runtime/browser-page-lifecycle-flush.ts';
import { createDefaultBackgroundTimers } from '@shared/resilience/timers.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { BrowserServerClockSession } from './browser-server-clock-session.ts';
import { BrowserServerClock } from './browser-server-clock.ts';

import { TransientClockError } from './read-server-clock-sample.ts';
import { readSocketClockSample, type ReadSocketClockSampleInput } from './read-socket-clock-sample.ts';
import { SocketClockWatch } from './socket-clock-watch.ts';

export interface StartDefaultBrowserServerClockSessionInput {
    readonly baseUrl: string;
    readonly serverPeerId: string;
    readonly readSocket: ReadSocketClockSampleInput['readSocket'];
    readonly dropSilentSocket: SocketClockWatch.Input['dropSilentSocket'];
    readonly directsRoom: SocketClockWatch.Input['directsRoom'];
    readonly signal: AbortSignal | undefined;
    readonly renewalDiagnostics: BrowserServerClockSession.RenewalFailureSink;
    readonly serverBuildSink: BrowserServerClock.ServerBuildSink;
}

/** A connection is usable only within these explicit clock-rate and monotonic precision assumptions. */
export const BROWSER_SERVER_CLOCK_DEFAULTS = {
    requestTimeoutMs: 2_000,
    policy: {
        // Up to an even round trip of this length, a message that lives 1 s still arrives in time by its receiver's clock.
        maxUncertaintyMs: 1_000,
        maxRelativeDriftPpm: 1_000,
        maxMonotonicErrorMs: 2
    },
    // At 900 ms connections were lost again and again, which disturbed the other players (D1199).
    maxEntryUncertaintyMs: 875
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
        // Players read this error. A first observation is refused only for its width: a slow network as a rule, but a
        // page too busy to read the answer, or a device that slept, widens it too.
        if (acquired.left?.code === 'invalid-observation') {
            throw new TransientClockError('Your connection is too slow to play. Try again.', {
                cause: acquired.left.cause
            });
        }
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
    const nowMonotonicMs = () => globalThis.performance.now();
    const clock = new BrowserServerClock({
        ...BROWSER_SERVER_CLOCK_DEFAULTS,
        baseUrl: input.baseUrl,
        expectedServerPeerId: input.serverPeerId
    }, {
        fetch: globalThis.fetch.bind(globalThis),
        nowMonotonicMs,
        nowDeviceEpochMs: () => Date.now(),
        serverBuildSink: input.serverBuildSink
    });
    const socketClockWatch = new SocketClockWatch({
        readSocket: input.readSocket,
        dropSilentSocket: input.dropSilentSocket,
        directsRoom: input.directsRoom,
        nowMonotonicMs
    });
    return new BrowserServerClockSession({
        clock,
        page: readBrowserPageLifecycle(),
        timers: createDefaultBackgroundTimers(),
        // Often enough to replace a slow answer soon and to notice a server time step. A held reading outlasts many
        // failed renewals: drift widens it by 2 ms a second, against the 1 s limit. The watch ends a room
        // director's connection sooner when an open socket gives only failed ones.
        refreshIntervalMs: 15_000,
        retryBackoff: { baseMs: 500, maxMs: 2_000 },
        acquisitionAttempts: 4,
        renewalDiagnostics: input.renewalDiagnostics,
        renewClock: () => {
            const socket = input.readSocket();
            // While the socket is not open, as between a drop and its reconnect, the clock is renewed over HTTP.
            if (socket?.readyState !== 1) {
                return clock.refresh();
            }
            return socketClockWatch.observe(
                socket,
                () =>
                    clock.refresh((signal, nowMonotonicMs) =>
                        readSocketClockSample({
                            readSocket: input.readSocket,
                            expectedServerPeerId: input.serverPeerId,
                            signal,
                            nowMonotonicMs
                        })
                    )
            );
        }
    });
}
