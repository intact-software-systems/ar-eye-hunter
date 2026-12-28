import { toDatabaseFailureResponse } from '@shared-server/http/database-failure-response.ts';
import {
    GroupPolicyDeniedError,
    isGroupPolicyDeniedError
} from '@shared-server/rallar-system/group-state/policy/group-policy-result.ts';
import type { ApiMutationFailure } from '@shared/api/mutation/api-mutation-failure.ts';
import { toError } from '@shared/resilience/to-error.ts';

import {
    createApiMutationFailure,
    toApiMutationFailureResponse,
    toApiMutationRateLimitResponse
} from '../routes/api-mutation-route-failure.ts';
import { toApiMutationFailureJsonObject } from '../routes/to-api-mutation-failure-json-object.ts';
import { isGroupAdmissionRateLimitedError } from '../services/group-admission-rate-limit.ts';

interface GroupStateErrorResponseWriter {
    json(value: object, status?: number): Response;
}

export function toGroupStateErrorResponse<Failure>(
    context: GroupStateErrorResponseWriter,
    error: Failure
): Response {
    if (isGroupPolicyDeniedError(error)) {
        return context.json(
            {
                error: error.message,
                code: error.denial.code,
                message: error.denial.message,
                details: error.denial.details
            },
            error.status
        );
    }

    const failure = toError(error);
    const databaseFailure = toDatabaseFailureResponse(context, failure);
    if (databaseFailure !== undefined) {
        return databaseFailure;
    }
    const message = failure.message;
    const status = readErrorStatus(error) ?? toFallbackStatus(message);
    const code = readErrorCode(error);

    return context.json({
        error: message,
        ...(code ? { code } : {})
    }, status);
}

interface GroupMutationFailureResponseWriter {
    json(value: ApiMutationFailure, status?: number): Response;
}

export function toGroupMutationErrorResponse<Failure>(
    context: GroupMutationFailureResponseWriter,
    error: Failure
): Response {
    if (isGroupAdmissionRateLimitedError(error)) {
        return toApiMutationRateLimitResponse(
            context,
            error.message,
            error.retryAfterSeconds * 1_000
        );
    }
    if (isGroupPolicyDeniedError(error)) {
        const failure = createApiMutationFailure({
            code: error.denial.code,
            status: error.status,
            message: error.denial.message,
            denial: {
                code: error.denial.code,
                message: error.denial.message,
                details: toApiMutationFailureJsonObject(error.denial.details)
            }
        });
        return context.json(failure, failure.status);
    }
    return toApiMutationFailureResponse(
        context,
        error instanceof Error ? error : new Error(String(error))
    );
}

function readErrorStatus<Failure>(error: Failure): number | undefined {
    if (
        typeof error !== 'object' || error === null || !('status' in error) || !Number.isSafeInteger(error.status) ||
        Number(error.status) < 400 || Number(error.status) > 599
    ) {
        return undefined;
    }
    return Number(error.status);
}

function readErrorCode<Failure>(error: Failure): string | undefined {
    return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' &&
            error.code.length > 0
        ? error.code
        : undefined;
}

function toFallbackStatus(message: string): number {
    return message.includes('not found')
        ? 404
        : message.startsWith('Unauthorized:')
        ? 401
        : message.startsWith('Forbidden:')
        ? 403
        : message.includes('already exists')
        ? 409
        : 400;
}
