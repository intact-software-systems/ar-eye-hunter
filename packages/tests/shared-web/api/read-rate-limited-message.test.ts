import { ApiHttpError, readRateLimitedMessage } from '@shared-web/browser/api/http-error.ts';
import { describe, expect, it } from 'vitest';

function refusal(status: number, message: string): ApiHttpError {
    const retry = status === 429
        ? { kind: 'rate-limited', retryAfterMs: 30_000, attempts: null, lane: null, queueAgeMs: null, dueAgeMs: null }
        : null;
    return new ApiHttpError(
        'POST',
        '/api/state/apps/app/workspaces/default/temporary-rooms/requests/request-1',
        status,
        JSON.stringify({ type: 'api-mutation-failure', version: 'canonical.v2', code: 'rate-limited', status, message, issues: null, denial: null, retry })
    );
}

describe('readRateLimitedMessage', () => {
    it('returns the server message of a 429 rate-limit refusal', () => {
        const message = 'Many rooms are being started right now. Try again in a moment.';
        expect(readRateLimitedMessage(refusal(429, message))).toBe(message);
    });

    it('finds the 429 refusal when it is wrapped as another error\'s cause', () => {
        const message = 'Many events are being started right now. Try again in a moment.';
        const wrapped = new Error('Could not host the event.', { cause: refusal(429, message) });
        expect(readRateLimitedMessage(wrapped)).toBe(message);
    });

    it('returns undefined for a non-429 refusal and for a plain error', () => {
        expect(readRateLimitedMessage(refusal(403, 'Forbidden.'))).toBeUndefined();
        expect(readRateLimitedMessage(new Error('API POST /x failed: 500 boom'))).toBeUndefined();
    });
});
