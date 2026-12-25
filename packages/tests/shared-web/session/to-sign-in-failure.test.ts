import { describe, expect, it } from 'vitest';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { toSignInFailure } from '@shared-web/browser/session/to-sign-in-failure.ts';

function refusal(status: number, message: string, retryAfterMs: number | null = null): ApiHttpError {
    const retry = status === 429
        ? { kind: 'rate-limited', retryAfterMs, attempts: null, lane: null, queueAgeMs: null, dueAgeMs: null }
        : null;
    const failure = { type: 'api-mutation-failure', version: 'canonical.v2', code: 'refused', status, message };
    return new ApiHttpError(
        'POST',
        '/api/auth/login/requests/request-1',
        status,
        JSON.stringify({ ...failure, issues: null, denial: null, retry })
    );
}

const NO_ANSWER = 'The server did not answer. Try again in a moment.';

describe('A sign-in that failed', () => {
    it.each([
        { told: 'Wrong username or password.', error: refusal(401, 'Unauthorized: Invalid username or password') },
        { told: 'Too many attempts. Wait 60 seconds and try again.', error: refusal(429, 'Too many login attempts', 60_000) },
        { told: 'Too many attempts. Wait 2 seconds and try again.', error: refusal(429, 'Too many login attempts', 1_200) },
        { told: 'Too many attempts. Wait a minute and try again.', error: refusal(429, 'Too many login attempts') },
        { told: 'This username is taken. Choose another one.', error: refusal(409, 'Auth username already exists') },
        { told: 'Username is required', error: refusal(400, 'Username is required') },
        { told: NO_ANSWER, error: refusal(503, 'State API is temporarily unavailable') },
        { told: NO_ANSWER, error: new ApiHttpError('POST', '/api/auth/login', 502, '<html>nginx</html>') },
        { told: NO_ANSWER, error: new TypeError('Failed to fetch') },
        { told: 'The page was closed.', error: new Error('The page was closed.') }
    ])('is told as "$told"', ({ told, error }) => {
        expect(toSignInFailure(error)).toMatchObject({ message: told, cause: error });
    });
});
