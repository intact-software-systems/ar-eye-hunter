import type { RemoteClockPolicy } from '@shared/resilience/remote-clock.ts';

/** A connection is usable only within these explicit clock-rate and monotonic precision assumptions. */
export const BROWSER_SERVER_CLOCK_POLICY: RemoteClockPolicy = {
    maxRoundTripMs: 500,
    maxAgeMs: 30_000,
    maxRelativeDriftPpm: 1_000,
    maxMonotonicErrorMs: 2
};
