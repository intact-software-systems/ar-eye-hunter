import { ApiHttpError } from './http-error.ts';
import { readRetryAfterMs } from './read-retry-after-ms.ts';

const UNSTATED_WAIT_MS = 1_000;
const FIRST_SPREAD_MS = 1_000;

export interface RateLimitRetryDelayInput {
    readonly error: Error;
    /** How many attempts were made, from 1. */
    readonly attempt: number;
    /** From 0 up to 1. */
    readonly random: number;
    readonly nowMs: number;
}

/**
 * The wait before the next attempt: never shorter than a 429 states, and 0 after any other failure. Clients refused
 * together are told the same wait, so each adds a random part, which doubles with every refusal: with it 100 players
 * refused by one room's limit all entered within 5 attempts, and without it some needed 10.
 */
export function computeRateLimitRetryDelayMs({ error, attempt, random, nowMs }: RateLimitRetryDelayInput): number {
    if (!(error instanceof ApiHttpError) || error.status !== 429) {
        return 0;
    }
    const statedWaitMs = readRetryAfterMs(error.headers, nowMs) ?? UNSTATED_WAIT_MS;
    return statedWaitMs + random * FIRST_SPREAD_MS * 2 ** (attempt - 1);
}
