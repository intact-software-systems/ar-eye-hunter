import { ApiHttpError } from '../api/http-error.ts';

const NO_ANSWER = 'The server did not answer. Try again in a moment.';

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
        // The browser rejects a request that got no answer with a TypeError.
        return error instanceof TypeError ? NO_ANSWER : error.message;
    }
    switch (error.status) {
        case 401:
            return 'Wrong username or password.';
        case 409:
            return 'This username is taken. Choose another one.';
        case 429:
            return `Too many attempts. Wait ${toWait(error)} and try again.`;
        default:
            return error.status < 500 ? error.mutationFailure?.message ?? NO_ANSWER : NO_ANSWER;
    }
}

function toWait({ mutationFailure }: ApiHttpError): string {
    const retryAfterMs = mutationFailure?.retry?.retryAfterMs;
    return retryAfterMs ? `${Math.ceil(retryAfterMs / 1000)} seconds` : 'a minute';
}
