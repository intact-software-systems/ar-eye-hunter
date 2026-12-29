import type { AuthSession } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Command, CommandTimedOutError } from '@shared/cache/Command.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { TryWithExhaustedError, TryWithPolicy } from '@shared/resilience/try-with-policy.ts';
import { WebSocketOpenError } from '@shared/websocket/web-socket-open-error.ts';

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
    try {
        return await new Command((signal) => {
            return TryWithPolicy.defaults().label('canonical view read')
                .maxAttempts(3).retryIntervalMsecs(250).maxRetryIntervalMsecs(1000)
                .retryIf((error) => !signal?.aborted && isRetryableApiViewFailure(toError(error)))
                .run(() => {
                    signal?.throwIfAborted();
                    return sendApiHttpRequest<never, ApiJsonValue>({
                        baseUrl: input.baseUrl,
                        path: input.path,
                        method: 'GET',
                        body: undefined,
                        options: { authSession: input.session, signal }
                    });
                });
        }, { signal: input.signal, timeoutMs: input.timeoutMs, maxAttempts: 1, errorOnNull: false }).run();
    }
    catch (error) {
        // Preserve definitive authority errors even when the last bounded attempt receives one.
        throw error instanceof TryWithExhaustedError ? error.cause : error;
    }
}

/** Distinguishes transient HTTP and network failures from downstream decode errors. */
export class ApiTransportError extends TypeError {}

export function throwApiTransportError(error: Error): never {
    throw error instanceof TypeError ? new ApiTransportError(error.message, { cause: error }) : error;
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

/** Whether the error, or a cause of it, is the server's answer with one of these statuses. */
export function isApiAnswer(error: Error, statuses: readonly number[]): boolean {
    return (error instanceof ApiHttpError && statuses.includes(error.status)) ||
        (error.cause instanceof Error && isApiAnswer(error.cause, statuses));
}

export function isRetryableApiViewStatus(status: number): boolean {
    return status === 408 || status === 429 || status >= 500;
}
