import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import {
    decodeApiMutationFailure,
    type ApiMutationFailure,
    type ApiMutationFailureJsonValue
} from '@shared/api/mutation/api-mutation-failure.ts';
import type { StateErrorResponse } from '@shared/api/state-types.ts';

export type ApiHttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

export class ApiHttpError extends Error {
    public readonly mutationFailure: ApiMutationFailure | undefined;

    public readonly policyError?: StateErrorResponse & Readonly<{ code: string; }>;

    public readonly method: ApiHttpMethod;
    public readonly path: string;
    public readonly status: number;
    public readonly bodyText: string;
    public readonly headers?: Headers;

    public constructor(
        method: ApiHttpMethod,
        path: string,
        status: number,
        bodyText: string,
        headers?: Headers
    ) {
        super(`API ${method} ${path} failed: ${status} ${bodyText}`);
        this.method = method;
        this.path = path;
        this.status = status;
        this.bodyText = bodyText;
        this.headers = headers;
        this.name = 'ApiHttpError';
        const body = decodeJsonBody(bodyText);
        this.mutationFailure = decodeApiMutationFailure(body);
        this.policyError = decodeApiPolicyError(body);
    }
}

/** Whether the server refused with this status, also when the refusal is the cause of another error. */
export function hasApiErrorStatus(error: Error, status: number): boolean {
    const seen = new Set<Error>();
    let cause: Error | undefined = error;
    while (cause !== undefined && !seen.has(cause)) {
        if (cause instanceof ApiHttpError && cause.status === status) {
            return true;
        }
        seen.add(cause);
        cause = cause.cause instanceof Error ? cause.cause : undefined;
    }
    return false;
}

export function readApiPolicyError<T>(
    error: T
): (StateErrorResponse & Readonly<{ code: string; }>) | undefined {
    return error instanceof ApiHttpError ? error.policyError : undefined;
}

/** The player-facing message a 429 rate-limit refusal carries, found anywhere in the error's cause chain. */
export function readRateLimitedMessage(error: Error): string | undefined {
    const seen = new Set<Error>();
    let cause: Error | undefined = error;
    while (cause !== undefined && !seen.has(cause)) {
        if (cause instanceof ApiHttpError && cause.status === 429 && cause.mutationFailure !== undefined) {
            return cause.mutationFailure.message;
        }
        seen.add(cause);
        cause = cause.cause instanceof Error ? cause.cause : undefined;
    }
    return undefined;
}

/** A body that is no JSON, as a proxy's page, says no more than an empty one. */
function decodeJsonBody(bodyText: string): ApiMutationFailureJsonValue {
    try {
        return JSON.parse(bodyText) as ApiMutationFailureJsonValue;
    }
    catch {
        return null;
    }
}

function decodeApiPolicyError(
    body: ApiMutationFailureJsonValue
): (StateErrorResponse & Readonly<{ code: string; }>) | undefined {
    if (!isApiJsonObject(body) || typeof body.error !== 'string' || typeof body.code !== 'string') {
        return undefined;
    }
    return {
        error: body.error,
        code: body.code,
        message: typeof body.message === 'string' ? body.message : undefined,
        details: isApiJsonObject(body.details) ? body.details : undefined
    };
}
