import { BROWSER_SERVER_CLOCK_DEFAULTS } from '@shared-web/browser/connection/server-clock/start-default-browser-server-clock-session.ts';

import type { AlmSevereEntryLimit } from './create-alm-severe-conditions.ts';

/**
 * The longest round trip within which a page of this build connects: it connects only with a reading of the server's
 * clock, which `computeRemoteClockWindow` refuses when the round trip and the error of its two monotonic readings
 * together pass the policy's bound. Nothing else in the profile knows which product symbol holds that bound.
 */
export function getAlmSevereEntryLimitOfBuild(): AlmSevereEntryLimit {
    const { maxRoundTripMs, maxMonotonicErrorMs } = BROWSER_SERVER_CLOCK_DEFAULTS.policy;
    return { maxRoundTripMs: maxRoundTripMs - 2 * maxMonotonicErrorMs };
}
