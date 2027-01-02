import type { AuthSession } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { StateErrorResponse } from '@shared/api/state-types.ts';
import { Command, CommandTimedOutError } from '@shared/cache/Command.ts';
import { computeRetryDelayMsecs } from '@shared/resilience/timing/compute-retry-delay-msecs.ts';
import { DeadlineAbortScope } from '@shared/resilience/timing/deadline-abort-scope.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { WebSocketOpenError } from '@shared/websocket/web-socket-open-error.ts';

import { ApiTransportError } from './api-transport-error.ts';
import { ApiHttpError } from './http-error.ts';
import { sendApiHttpRequest } from './send-api-http-request.ts';

export interface ReadApiViewInput {
    readonly baseUrl: string;
    readonly path: string;
    readonly session: AuthSession;
    readonly signal: AbortSignal;
    readonly timeoutMs: number;
}

/** A lost invalidation read gets bounded transport recovery; domain decoding stays with its view owner. */
export async function readApiView(input: ReadApiViewInput): Promise<ApiJsonValue> {
    const deadline = new DeadlineAbortScope({
        parentSignal: input.signal,
        timeoutMs: input.timeoutMs,
        toParentReason: (signal) => signal.reason,
        toTimeoutReason: () => new CommandTimedOutError(input.timeoutMs)
    });
    try {
        return await new Command((signal) =>
            sendApiHttpRequest<never, ApiJsonValue>({
                baseUrl: input.baseUrl,
                path: input.path,
                method: 'GET',
                body: undefined,
                options: { authSession: input.session, signal }
            }), {
            signal: deadline.signal,
            errorOnNull: false,
            maxAttempts: 3,
            shouldRetry: (error) => isRetryableApiViewFailure(toError(error)),
            retryDelayMs: (_, attempt) =>
                computeRetryDelayMsecs({
                    attempt,
                    baseMsecs: 250,
                    maxMsecs: 1000,
                    factor: 2,
                    jitterRatio: 0.2,
                    randomUnit: Math.random()
                })
        }).run();
    }
    catch (error) {
        if (deadline.origin() === 'timeout') {
            throw deadline.signal.reason;
        }
        throw error;
    }
    finally {
        deadline.cleanup();
    }
}

/** Only transport and temporary server failures can be superseded by newer authorized stream state. */
export function isRetryableApiViewFailure(error: Error): boolean {
    return error instanceof ApiHttpError
        ? isRetryableApiViewStatus(error.status)
        : error instanceof TypeError || error instanceof CommandTimedOutError;
}

/**
 * Whether the error, or a cause of it, says that the server did not answer or could not serve the request just now. A
 * socket that did not open counts too: the ticket of the next attempt tells whether the server refuses for good.
 */
export function isTemporaryApiFailure(error: Error): boolean {
    return isRetryableApiViewFailure(error) || error instanceof WebSocketOpenError ||
        (error.cause instanceof Error && isTemporaryApiFailure(error.cause));
}

/** Whether the error, or a cause of it, says that the request failed on the network. A timeout does not say so. */
export function isApiUnreachable(error: Error): boolean {
    return error instanceof TypeError || (error.cause instanceof Error && isApiUnreachable(error.cause));
}

/**
 * Whether the error itself says that no answer came from the server: the connection failed, the page stopped waiting, or
 * a proxy answered in the server's place, without the error body the server gives. An error that such a failure caused
 * has words of its own.
 */
export function isUnansweredApiRequest(error: Error): boolean {
    return error instanceof ApiTransportError || error instanceof CommandTimedOutError ||
        error instanceof WebSocketOpenError ||
        (error instanceof ApiHttpError && [502, 503, 504].includes(error.status) &&
            error.mutationFailure === undefined && !hasErrorText(error.bodyText));
}

/** Without a mutation failure the API says what failed as an `error` text, and not always with a code beside it. */
function hasErrorText(bodyText: string): boolean {
    try {
        return typeof (JSON.parse(bodyText) as Partial<StateErrorResponse> | null)?.error === 'string';
    }
    catch {
        return false;
    }
}

/** Whether the error, or a cause of it, is the server's answer with one of these statuses. */
export function isApiAnswer(error: Error, statuses: readonly number[]): boolean {
    return (error instanceof ApiHttpError && statuses.includes(error.status)) ||
        (error.cause instanceof Error && isApiAnswer(error.cause, statuses));
}

/** Whether the error, or a cause of it, is the server's word that the thing is gone or that the person may not see it. */
export function isAccessEnded(error: Error): boolean {
    return isApiAnswer(error, [401, 403, 404, 410]);
}

export function isRetryableApiViewStatus(status: number): boolean {
    return status === 408 || status === 429 || status >= 500;
}
