import type { ArenaPageClock } from '../../../apps/ar-eye-hunter-v1/src/game/arena-page-clock.ts';

/** A page whose device shows the server's time, so its three clocks move with the test's one `Date.now`. */
export const TRUE_DEVICE_CLOCK: ArenaPageClock = {
    nowMatchEpochMs: () => Date.now(),
    nowDeviceEpochMs: () => Date.now(),
    nowMonotonicMs: () => Date.now()
};
