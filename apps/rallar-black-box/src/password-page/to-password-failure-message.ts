import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { toSignInFailure } from '@shared-web/browser/auth/to-sign-in-failure.ts';

interface ResetFailureTime {
    readonly expiresAtEpochMs: number | null;
    readonly nowEpochMs: number;
}

/** The server gives a wrong, used and late code one answer; the link tells when its code ends. */
export function toResetFailureMessage(error: Error, { expiresAtEpochMs, nowEpochMs }: ResetFailureTime): string {
    if (!isRefusal(error, [403])) {
        return toSignInFailure(error).message;
    }
    return expiresAtEpochMs !== null && nowEpochMs >= expiresAtEpochMs
        ? 'This link has expired. Ask the person who invited you for a new link.'
        : 'This code does not work. Perhaps you have used it already: then sign in with the password you set. A code ' +
            'works once and for one hour. Check the username and the code, or ask the person who invited you for a new link.';
}

export function toChangeFailureMessage(error: Error): string {
    return isRefusal(error, [401, 403, 409]) && !isSignIn(error)
        ? 'The password was not changed. Try again.'
        : toSignInFailure(error).message;
}

/** An answer without the server's own message came from something before the server. */
function isRefusal(error: Error, statuses: readonly number[]): error is ApiHttpError {
    return error instanceof ApiHttpError && error.mutationFailure !== undefined && statuses.includes(error.status);
}

function isSignIn({ path }: ApiHttpError): boolean {
    return path.startsWith('/api/auth/login/');
}
