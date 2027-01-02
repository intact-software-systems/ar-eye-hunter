import { toExponentialBackoffMs } from '@shared/resilience/ComputeAsyncTask.ts';

const FIRST_REPEAT_MS = 500;
export const LONGEST_REPEAT_MS = 15_000;

/**
 * The wait before the host sends the same state again, after it has sent it `sentCount` times. A granted topic replays
 * nothing, and a newcomer subscribes only once the host's grant has reached it, so the first repeats come close.
 */
export function computeRepeatWaitMs(sentCount: number): number {
    return toExponentialBackoffMs(sentCount, LONGEST_REPEAT_MS, FIRST_REPEAT_MS);
}
