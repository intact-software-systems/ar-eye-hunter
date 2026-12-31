import type {
    LoginRequest,
    LoginResponse,
    LogoutRequest,
    LogoutResponse,
    RegisterRequest,
    RegisterResponse
} from '@shared/api/api-config.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';

import { readApiBaseUrl } from '../api-client-config.ts';
import {
    isolatedAccountRequest,
    readApiRequestSession,
    sendApiHttpRequest,
    type ApiMutationRequestOptions
} from '../api/send-api-http-request.ts';

export async function loginToApi(
    request: LoginRequest,
    options: ApiMutationRequestOptions,
    isolatedBaseUrl?: string
): Promise<LoginResponse> {
    return await sendApiHttpRequest<LoginRequest, LoginResponse>({
        baseUrl: isolatedBaseUrl ?? readApiBaseUrl(),
        isolated: isolatedBaseUrl === undefined ? undefined : isolatedAccountRequest,
        path: toApiMutationRequestPath('/api/auth/login', options.requestId),
        method: 'POST',
        body: request,
        options
    });
}

export async function registerWithApi(
    request: RegisterRequest,
    options: ApiMutationRequestOptions
): Promise<RegisterResponse> {
    return await sendApiHttpRequest<RegisterRequest, RegisterResponse>({
        baseUrl: readApiBaseUrl(),
        path: toApiMutationRequestPath('/api/auth/register', options.requestId),
        method: 'POST',
        body: request,
        options
    });
}

export async function logoutFromApi(
    options: ApiMutationRequestOptions,
    isolatedBaseUrl?: string
): Promise<LogoutResponse> {
    return await sendApiHttpRequest<LogoutRequest, LogoutResponse>({
        baseUrl: isolatedBaseUrl ?? readApiBaseUrl(),
        isolated: isolatedBaseUrl === undefined ? undefined : isolatedAccountRequest,
        path: toApiMutationRequestPath('/api/auth/logout', options.requestId),
        method: 'POST',
        body: { sessionId: readApiRequestSession(options)?.sessionId },
        options
    });
}
