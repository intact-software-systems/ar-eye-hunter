import { ApiHttpError } from './http-error.ts';

const FORBIDDEN_PREFIX = /^Forbidden: /u;

/** What a failed request can tell a person: the server's own message, never the request's address or the answer's body. */
export function toApiFailureMessage(error: Error): string {
    if (!(error instanceof ApiHttpError)) {
        return error.message;
    }
    const message = error.mutationFailure?.message ?? error.policyError?.message;
    return message?.replace(FORBIDDEN_PREFIX, '') ?? `The server answered ${error.status}.`;
}
