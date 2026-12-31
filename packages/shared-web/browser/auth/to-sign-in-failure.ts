import type { RegistrationRefusalCode } from '@shared/api/api-config.ts';
import { CommandTimedOutError } from '@shared/cache/Command.ts';
import { ApiHttpError } from '../api/http-error.ts';
import { toApiFailureMessage } from '../api/to-api-failure-message.ts';

const REGISTRATION_REFUSALS: Readonly<Record<RegistrationRefusalCode, string>> = {
    'invitation-code-required': 'A new account needs an invitation code. Ask the person who invited you.',
    'invitation-code-refused': 'This invitation code does not work. Check it, or ask for the current one.',
    'registration-closed': 'New accounts cannot be registered here. Log in with an account you have.'
};
const UNREACHABLE = 'Could not reach the server. Try again in a moment.';

/**
 * A failed login or registration in words for the player; the cause stays with it. Only for these two requests: a 401
 * to any other says that a session is no longer accepted. The server gives a wrong password and an unknown name the
 * same answer, and so does this.
 */
export function toSignInFailure(error: Error): Error {
    return new Error(toSignInFailureMessage(error), { cause: error });
}

/** For a page without a field for the invitation code: `newAccounts` says instead where an account is made. */
export function toSignInFailureWithoutCodeField(error: Error, newAccounts: string): Error {
    const failure = toSignInFailure(error);
    return needsInvitationCode(failure) ? new Error(newAccounts, { cause: error }) : failure;
}

/** Whether a failed sign-in asks for an invitation code, or for another one. */
export function needsInvitationCode({ cause }: Error): boolean {
    const code = cause instanceof ApiHttpError ? cause.mutationFailure?.code : undefined;
    return code === 'invitation-code-required' || code === 'invitation-code-refused';
}

function toSignInFailureMessage(error: Error): string {
    if (!(error instanceof ApiHttpError)) {
        return isUnanswered(error) ? UNREACHABLE : error.message;
    }
    if (error.status === 429) {
        return `Too many attempts. Wait ${toWait(error)} and try again.`;
    }
    // An answer without the server's own message came from something before the server.
    if (error.status >= 500 || !error.mutationFailure) {
        return UNREACHABLE;
    }
    const refusal = error.path.startsWith('/api/auth/register')
        ? toRegistrationRefusal(error.status, error.mutationFailure.code)
        : error.status === 401
        ? 'Wrong username or password.'
        : undefined;
    return refusal ?? toApiFailureMessage(error);
}

function toRegistrationRefusal(status: number, code: string): string | undefined {
    if (isRegistrationRefusalCode(code)) {
        return REGISTRATION_REFUSALS[code];
    }
    switch (status) {
        case 401:
        case 403:
            return REGISTRATION_REFUSALS['registration-closed'];
        case 409:
            return 'This username is taken. Log in if it is yours, or choose another one.';
        default:
            return undefined;
    }
}

function isRegistrationRefusalCode(code: string): code is RegistrationRefusalCode {
    return Object.hasOwn(REGISTRATION_REFUSALS, code);
}

/**
 * The browser rejects a request without an answer with a TypeError, an answer that is no JSON with a SyntaxError, and
 * a request that took longer than its signal allows with a TimeoutError.
 */
function isUnanswered(error: Error): boolean {
    return error instanceof TypeError || error instanceof SyntaxError || error instanceof CommandTimedOutError ||
        error.name === 'TimeoutError';
}

function toWait({ mutationFailure }: ApiHttpError): string {
    const retryAfterMs = mutationFailure?.retry?.retryAfterMs;
    return retryAfterMs ? `${Math.ceil(retryAfterMs / 1000)} seconds` : 'a minute';
}
