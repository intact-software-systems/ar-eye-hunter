import type { ChangePasswordRequest, PasswordReplacedResponse, ResetPasswordRequest } from '@shared/api/api-config.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';

import {
    isolatedAccountRequest,
    sendApiHttpRequest,
    type ApiMutationRequestOptions
} from '../api/send-api-http-request.ts';

/** Sets a new password with a code from an administrator; needs no session. */
export async function resetPasswordWithApi(
    request: ResetPasswordRequest,
    options: ApiMutationRequestOptions,
    baseUrl: string
): Promise<PasswordReplacedResponse> {
    return await sendApiHttpRequest<ResetPasswordRequest, PasswordReplacedResponse>({
        baseUrl,
        isolated: isolatedAccountRequest,
        path: toApiMutationRequestPath('/api/auth/password/reset', options.requestId),
        method: 'POST',
        body: request,
        options
    });
}

/** Changes the password of the account of `options.authSession`. */
export async function changePasswordWithApi(
    request: ChangePasswordRequest,
    options: ApiMutationRequestOptions,
    baseUrl: string
): Promise<PasswordReplacedResponse> {
    return await sendApiHttpRequest<ChangePasswordRequest, PasswordReplacedResponse>({
        baseUrl,
        isolated: isolatedAccountRequest,
        path: toApiMutationRequestPath('/api/auth/password/change', options.requestId),
        method: 'POST',
        body: request,
        options
    });
}
