import {
    decodeApiMutationFailure,
    type ApiMutationFailure,
    type ApiMutationFailureJsonObject,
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
        this.mutationFailure = parseApiMutationFailure(bodyText);
        this.policyError = parseApiPolicyError(bodyText);
    }
}

/** Whether the server refused with this status, also when the refusal is the cause of another error. */
export function hasApiErrorStatus(error: Error, status: number): boolean {
    return findApiHttpError(error, (cause) => cause.status === status) !== undefined;
}

export function readApiPolicyError<T>(
    error: T
): (StateErrorResponse & Readonly<{ code: string; }>) | undefined {
    return error instanceof ApiHttpError ? error.policyError : undefined;
}

/** The player-facing message a 429 rate-limit refusal carries, found anywhere in the error's cause chain. */
export function readRateLimitedMessage(error: Error): string | undefined {
    return findApiHttpError(error, (cause) => cause.status === 429 && cause.mutationFailure !== undefined)
        ?.mutationFailure?.message;
}

/** The first match among the error and its causes. */
function findApiHttpError(error: Error, isMatch: (error: ApiHttpError) => boolean): ApiHttpError | undefined {
    if (error instanceof ApiHttpError && isMatch(error)) {
        return error;
    }
    return error.cause instanceof Error ? findApiHttpError(error.cause, isMatch) : undefined;
}

function parseApiMutationFailure(bodyText: string): ApiMutationFailure | undefined {
    try {
        return decodeApiMutationFailure(JSON.parse(bodyText) as ApiMutationFailureJsonValue);
    }
    catch {
        return undefined;
    }
}

function parseApiPolicyError(
    bodyText: string
): (StateErrorResponse & Readonly<{ code: string; }>) | undefined {
    try {
        const value = JSON.parse(bodyText) as ApiMutationFailureJsonValue;
        if (!isRecord(value) || typeof value.error !== 'string' || typeof value.code !== 'string') {
            return undefined;
        }
        return {
            error: value.error,
            code: value.code,
            message: typeof value.message === 'string' ? value.message : undefined,
            details: isRecord(value.details) ? value.details : undefined
        };
    }
    catch {
        return undefined;
    }
}

function isRecord(value: ApiMutationFailureJsonValue): value is ApiMutationFailureJsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
