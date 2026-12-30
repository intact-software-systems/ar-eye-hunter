import { describe, expect, it } from 'vitest';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { needsInvitationCode, toSignInFailure } from '@shared-web/browser/auth/to-sign-in-failure.ts';
import { CommandTimedOutError } from '@shared/cache/Command.ts';

import { createRefusedSignIn } from './create-refused-sign-in.ts';

const UNREACHABLE = 'Could not reach the server. Try again in a moment.';
const CLOSED = 'New accounts cannot be registered here. Log in with an account you have.';

function refuse(request: 'login' | 'register', status: number, message: string, retryAfterMs: number | null = null): ApiHttpError {
    return createRefusedSignIn({ request, status, message, retryAfterMs });
}

describe('A sign-in that failed', () => {
    it.each([
        { told: 'Wrong username or password.', error: refuse('login', 401, 'Unauthorized: Invalid username or password') },
        { told: 'Too many attempts. Wait 60 seconds and try again.', error: refuse('login', 429, 'Too many login attempts', 60_000) },
        { told: 'Too many attempts. Wait 2 seconds and try again.', error: refuse('register', 429, 'Too many registration attempts', 1_200) },
        { told: 'Too many attempts. Wait a minute and try again.', error: refuse('login', 429, 'Too many login attempts') },
        { told: CLOSED, error: refuse('register', 401, 'Unauthorized: Missing bearer token') },
        { told: CLOSED, error: refuse('register', 403, 'Forbidden: admin auth session required to register users') },
        {
            told: 'This username is taken. Log in if it is yours, or choose another one.',
            error: refuse('register', 409, 'Auth username already exists')
        },
        { told: 'Auth session identity collision', error: refuse('login', 409, 'Auth session identity collision') },
        { told: 'Username is required', error: refuse('register', 400, 'Username is required') },
        { told: UNREACHABLE, error: refuse('login', 503, 'The service is temporarily unavailable') },
        { told: UNREACHABLE, error: new ApiHttpError('POST', '/api/auth/login', 403, '<html>proxy</html>') },
        { told: UNREACHABLE, error: new ApiHttpError('POST', '/api/auth/register', 403, '<html>proxy</html>') },
        { told: UNREACHABLE, error: new TypeError('Failed to fetch') },
        { told: UNREACHABLE, error: new SyntaxError('Unexpected token <') },
        { told: UNREACHABLE, error: new CommandTimedOutError(10_000) },
        { told: 'The page was closed.', error: new Error('The page was closed.') }
    ])('is told as "$told" after $error.message', ({ told, error }) => {
        expect(toSignInFailure(error)).toMatchObject({ message: told, cause: error });
    });
});

describe('A registration the invitation policy refused', () => {
    it.each([
        {
            code: 'invitation-code-required',
            told: 'A new account needs an invitation code. Ask the person who invited you.',
            asks: true
        },
        {
            code: 'invitation-code-refused',
            told: 'This invitation code does not work. Check it, or ask for the current one.',
            asks: true
        },
        { code: 'registration-closed', told: CLOSED, asks: false }
    ])('is told in words and asks for a code only when one helps: $code', ({ code, told, asks }) => {
        const failure = toSignInFailure(
            createRefusedSignIn({ request: 'register', status: 403, message: 'Forbidden: no', retryAfterMs: null, code })
        );
        expect(failure.message).toBe(told);
        expect(needsInvitationCode(failure)).toBe(asks);
    });
});
