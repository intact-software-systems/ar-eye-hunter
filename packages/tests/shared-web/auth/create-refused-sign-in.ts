import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';

interface RefusedSignInInput {
    readonly request: 'login' | 'register' | 'password/change' | 'password/reset';
    readonly status: number;
    readonly message: string;
    readonly retryAfterMs: number | null;
    readonly code?: string;
}

/** The server's own refusal of a login, a registration or a new password, in the form its routes answer with. */
export function createRefusedSignIn({ request, status, message, retryAfterMs, code = 'refused' }: RefusedSignInInput): ApiHttpError {
    const retry = status === 429
        ? { kind: 'rate-limited', retryAfterMs, attempts: null, lane: null, queueAgeMs: null, dueAgeMs: null }
        : null;
    const failure = { type: 'api-mutation-failure', version: 'canonical.v2', code, status, message };
    return new ApiHttpError(
        'POST',
        `/api/auth/${request}/requests/request-1`,
        status,
        JSON.stringify({ ...failure, issues: null, denial: null, retry })
    );
}
