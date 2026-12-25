import { BROWSER_SERVER_CLOCK_DEFAULTS } from '@shared-web/browser/connection/server-clock/start-default-browser-server-clock-session.ts';
import { computeRemoteClockWindow } from '@shared/resilience/remote-clock.ts';

import type { AlmSevereEntryLimit } from './create-alm-severe-conditions.ts';

/** The width of a reading does not depend on the instant it states, which only has to be a possible one. */
const ANY_EPOCH_MS = 1_800_000_000_000;

/**
 * The longest round trip, in whole milliseconds, within which a page of this build connects: the first reading of the
 * server's clock may be so wide and no wider. Nothing else in the profile knows which product symbol holds that bound.
 */
export function getAlmSevereEntryLimitOfBuild(): AlmSevereEntryLimit {
    let maxRoundTripMs = BROWSER_SERVER_CLOCK_DEFAULTS.maxEntryUncertaintyMs;
    while (maxRoundTripMs > 0 && !isEntryReadingTaken(maxRoundTripMs)) {
        maxRoundTripMs -= 1;
    }
    return { maxRoundTripMs };
}

/** Asked of the product's own check, whose width adds drift, error and rounding to the round trip. */
function isEntryReadingTaken(roundTripMs: number): boolean {
    const { policy, maxEntryUncertaintyMs } = BROWSER_SERVER_CLOCK_DEFAULTS;
    return computeRemoteClockWindow({
        observation: {
            remoteEpochMs: ANY_EPOCH_MS,
            requestStartedAtMonotonicMs: 0,
            responseReceivedAtMonotonicMs: roundTripMs
        },
        unmeasuredElapsedMs: 0,
        policy: { ...policy, maxUncertaintyMs: maxEntryUncertaintyMs },
        nowMonotonicMs: roundTripMs
    }).right !== undefined;
}
