import { expect, it } from 'vitest';

import { toChangeFailureMessage, toResetFailureMessage } from '../../../../apps/rallar-black-box/src/password-page/to-password-failure-message.ts';
import { createRefusedSignIn } from '../../shared-web/auth/create-refused-sign-in.ts';

const HOUR_MS = 3_600_000;
const UNREACHABLE = 'Could not reach the server. Try again in a moment.';

function refuse(
    request: 'login' | 'password/change' | 'password/reset',
    status: number,
    retryAfterMs: number | null = null
) {
    return createRefusedSignIn({ request, status, message: 'Password must be shorter', retryAfterMs });
}

it('tells an expired link from a code that is wrong or used', () => {
    const refused = refuse('password/reset', 403);
    const expiry = { expiresAtEpochMs: HOUR_MS };

    expect(toResetFailureMessage(refused, { ...expiry, nowEpochMs: HOUR_MS })).toMatch(/^This link has expired\. .*new link/u);
    for (const told of [{ ...expiry, nowEpochMs: HOUR_MS - 1 }, { expiresAtEpochMs: null, nowEpochMs: HOUR_MS }]) {
        expect(toResetFailureMessage(refused, told)).toMatch(/^This code does not work\. .*used.*one hour.*new link/u);
    }
});

it.each([
    { told: UNREACHABLE, error: new TypeError('Failed to fetch') },
    { told: UNREACHABLE, error: new DOMException('signal timed out', 'TimeoutError') },
    { told: UNREACHABLE, error: refuse('password/reset', 503) },
    { told: 'Too many attempts. Wait 60 seconds and try again.', error: refuse('password/reset', 429, 60_000) },
    { told: 'Password must be shorter', error: refuse('password/reset', 400) }
])('tells "$told" after $error.message', ({ told, error }) => {
    expect(toResetFailureMessage(error, { expiresAtEpochMs: null, nowEpochMs: 0 })).toBe(told);
    expect(toChangeFailureMessage(error)).toBe(told);
});

it('tells a wrong current password, and a session that ended before the change', () => {
    expect(toChangeFailureMessage(refuse('login', 401))).toBe('Wrong username or password.');
    for (const status of [401, 403, 409]) {
        expect(toChangeFailureMessage(refuse('password/change', status)))
            .toBe('The password was not changed. Try again.');
    }
});
