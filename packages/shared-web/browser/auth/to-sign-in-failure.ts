import { CommandTimedOutError } from '@shared/cache/Command.ts';
import { ApiHttpError } from '../api/http-error.ts';
import { toApiFailureMessage } from '../api/to-api-failure-message.ts';

const UNREACHABLE = 'Could not reach the server. Try again in a moment.';

/**
 * A failed login or registration in words for the player; the cause stays with it. Only for these two requests: a 401
 * to any other says that a session is no longer accepted. The server gives a wrong password and an unknown name the
 * same answer, and so does this.
 */
export function toSignInFailure(error: Error): Error {
    return new Error(toSignInFailureMessage(error), { cause: error });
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
        ? toRegistrationRefusal(error.status)
        : error.status === 401
        ? 'Wrong username or password.'
        : undefined;
    return refusal ?? toApiFailureMessage(error);
}

function toRegistrationRefusal(status: number): string | undefined {
    switch (status) {
        case 401:
        case 403:
            return 'New accounts cannot be registered here. Log in with an account you have.';
        case 409:
            return 'This username is taken. Log in if it is yours, or choose another one.';
        default:
            return undefined;
    }
}

/** The browser rejects a request without an answer with a TypeError, and an answer that is no JSON with a SyntaxError. */
function isUnanswered(error: Error): boolean {
    return error instanceof TypeError || error instanceof SyntaxError || error instanceof CommandTimedOutError;
}

function toWait({ mutationFailure }: ApiHttpError): string {
    const retryAfterMs = mutationFailure?.retry?.retryAfterMs;
    return retryAfterMs ? `${Math.ceil(retryAfterMs / 1000)} seconds` : 'a minute';
}
