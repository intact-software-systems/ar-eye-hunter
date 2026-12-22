import { computeRateLimitRetryDelayMs } from '@shared-web/browser/api/compute-rate-limit-retry-delay-ms.ts';
import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { describe, expect, it } from 'vitest';

describe('computeRateLimitRetryDelayMs', () => {
    it.each([
        { retryAfter: '1', attempt: 1, random: 0, delayMs: 1_000 },
        { retryAfter: '1', attempt: 1, random: 0.5, delayMs: 1_500 },
        { retryAfter: '1', attempt: 3, random: 0.5, delayMs: 3_000 },
        { retryAfter: '60', attempt: 1, random: 0.5, delayMs: 60_500 },
        { retryAfter: null, attempt: 1, random: 0, delayMs: 1_000 }
    ])('waits $delayMs ms after refusal $attempt with Retry-After $retryAfter', ({ retryAfter, attempt, random, delayMs }) => {
        const headers = new Headers(retryAfter === null ? {} : { 'Retry-After': retryAfter });
        const error = new ApiHttpError('POST', '/join', 429, 'too many', headers);

        expect(computeRateLimitRetryDelayMs({ error, attempt, random, nowMs: 0 })).toBe(delayMs);
    });

    it('adds no wait to another failure', () => {
        const error = new ApiHttpError('POST', '/join', 503, 'unavailable');

        expect(computeRateLimitRetryDelayMs({ error, attempt: 1, random: 0.5, nowMs: 0 })).toBe(0);
        expect(computeRateLimitRetryDelayMs({ error: new TypeError('offline'), attempt: 1, random: 0.5, nowMs: 0 })).toBe(0);
    });
});
