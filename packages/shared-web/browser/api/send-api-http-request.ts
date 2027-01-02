import { browserTabSession } from '@shared-web/browser/session/browser-tab-session.ts';
import { AL_TRACE_ID_HTTP_HEADER, decodeALTraceId, newALTraceId } from '@shared/al-contracts/trace/al-trace-id.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import { throwRallarValidation } from '@shared/api/rallar-validation.ts';

import { toApiTransportError } from './api-transport-error.ts';
import { ApiHttpError, type ApiHttpMethod } from './http-error.ts';

export const isolatedAccountRequest = {
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
    referrerPolicy: 'no-referrer'
} as const;

export interface ApiRequestOptions {
    readonly signal?: AbortSignal;
    readonly authSession?: AuthSession | null;
    /** An earlier operation's trace sent as `x-request-id`, as `RallarMessageSendBase.traceId`; absent, a new trace. */
    readonly traceId?: string;
}

export interface ApiMutationRequestOptions extends ApiRequestOptions {
    readonly requestId: string;
}

export interface SendApiHttpRequestInput<TRequest> {
    readonly baseUrl: string;
    /** A separate account must not share cookies, referrers, responses or redirects with the active tab. */
    readonly isolated?: typeof isolatedAccountRequest;
    readonly path: string;
    readonly method: ApiHttpMethod;
    /** Required by POST and PUT; absent, the request has no body. */
    readonly body: TRequest | undefined;
    /** Absent, the request reads the session the page's tab runs as and has no abort signal. */
    readonly options: ApiRequestOptions | undefined;
}

/**
 * The session a request authenticates as: an absent `authSession` reads the session the page's tab runs as, so a tab
 * another tab's login stopped sends as none (D1135); `null` is none.
 */
export function readApiRequestSession(options: ApiRequestOptions): AuthSession | undefined {
    if (options.authSession === undefined) {
        return browserTabSession.read();
    }
    return options.authSession ?? undefined;
}

/** A malformed caller `traceId` is refused with the send path's `RallarValidationError` before any request. */
export function newApiRequestHeaders(options: ApiRequestOptions): Headers {
    const traceId = options.traceId === undefined
        ? newALTraceId()
        : decodeALTraceId(options.traceId).fold((issue) => throwRallarValidation([issue]), (value) => value);
    const headers = new Headers({ 'content-type': 'application/json', [AL_TRACE_ID_HTTP_HEADER]: traceId });
    const session = readApiRequestSession(options);
    if (session) {
        headers.set('authorization', `Bearer ${session.accessToken}`);
        headers.set('x-client-id', session.clientId);
    }
    return headers;
}

export function readApiErrorBody(response: Response): Promise<string> {
    return response.text().catch(() => '');
}

export async function sendApiHttpRequest<TRequest, TResult>(
    input: SendApiHttpRequestInput<TRequest>
): Promise<TResult> {
    const options = input.options ?? {};
    const request = {
        method: input.method,
        ...input.isolated,
        headers: newApiRequestHeaders(options),
        signal: options.signal,
        body: toHttpRequestBody(input, options)
    };
    try {
        const response = await fetch(`${input.baseUrl}${input.path}`, request);
        if (!response.ok) {
            throw new ApiHttpError(
                input.method,
                input.path,
                response.status,
                await readApiErrorBody(response),
                response.headers
            );
        }
        return (await response.json()) as TResult;
    }
    catch (error) {
        throw toApiTransportError(error);
    }
}

function toHttpRequestBody<TRequest>(
    { method, path, body }: SendApiHttpRequestInput<TRequest>,
    options: ApiRequestOptions
): string | undefined {
    if ((method === 'POST' || method === 'PUT') && body === undefined) {
        throw new Error(`${method} ${path} requires a body`);
    }
    if (method === 'GET' || body === undefined) {
        return undefined;
    }
    return JSON.stringify(toRequestIdFreeBody(body, options));
}

function toRequestIdFreeBody<TRequest>(body: TRequest, options: ApiRequestOptions): TRequest | object {
    return 'requestId' in options && isApiJsonObject(body)
        ? Object.fromEntries(Object.entries(body).filter(([key]) => key !== 'requestId'))
        : body;
}
