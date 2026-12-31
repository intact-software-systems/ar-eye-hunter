import type { Context, Hono } from 'hono';

import { readRateLimiter, readRequestClientKey } from '@shared-server/http/rate-limit-service.ts';
import { normalizeAuthUsername } from '@shared-server/rallar-system/auth/credentials/normalize-auth-username.ts';
import type { AppAuthInboxService } from '@shared-server/rallar-system/auth/inbox/app-auth-inbox-service.ts';
import type { ApiMutationFailureJsonObject } from '@shared/api/mutation/api-mutation-failure.ts';
import { RateLimiter, RateLimiterPolicy } from '@shared/resilience/rate-limiter.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { ApiV1AuthenticationConfiguration } from '../../configuration/api-v1-configuration.ts';
import { toApiMutationFailureResponse, toApiMutationRateLimitResponse } from '../api-mutation-route-failure.ts';
import type { ConfigRouteDependencies } from '../config-route.ts';
import { readAuthMutationRequest, requireAuthMutationResult, toJsonResponse } from './auth-mutation-route-support.ts';

export interface AuthPasswordRouteDependencies {
    readonly accounts: Pick<AppAuthInboxService, 'changePassword' | 'resetPassword'>;
    readonly requireApiAuthSession: ConfigRouteDependencies['requireApiAuthSession'];
    /** The limits of a login: these requests prove a secret as a login does. */
    readonly rateLimits: Pick<ApiV1AuthenticationConfiguration['rateLimits'], 'windowMs' | 'loginIp' | 'loginUsername'>;
}

export function registerAuthPasswordRoutes(app: Hono, dependencies: AuthPasswordRouteDependencies): void {
    const { windowMs, loginIp, loginUsername } = dependencies.rateLimits;
    const addressLimit = new RateLimiterPolicy(windowMs, loginIp);
    const accountLimit = new RateLimiterPolicy(windowMs, loginUsername);
    app.post(
        '/api/auth/password/change/requests/:requestId',
        (context) => changePasswordResponse(context, dependencies, accountLimit)
    );
    app.post(
        '/api/auth/password/reset/requests/:requestId',
        (context) => resetPasswordResponse(context, dependencies, { addressLimit, accountLimit })
    );
}

async function changePasswordResponse(
    context: Context,
    dependencies: AuthPasswordRouteDependencies,
    accountLimit: RateLimiterPolicy
): Promise<Response> {
    try {
        const session = await dependencies.requireApiAuthSession(context.req);
        const { requestId, traceId, body } = await readAuthMutationRequest(context);
        const currentPassword = readRequiredText(body, 'currentPassword');
        const newPassword = readRequiredText(body, 'newPassword');
        return await RateLimiter.tryToRunOrDefault<Response>(
            readRateLimiter('auth-password-change', session.clientId, accountLimit),
            async () =>
                toJsonResponse(requireAuthMutationResult(
                    await dependencies.accounts.changePassword({
                        requestId,
                        traceId,
                        session,
                        currentPassword,
                        newPassword
                    })
                )),
            toApiMutationRateLimitResponse(
                context,
                'Too many attempts to change this password',
                dependencies.rateLimits.windowMs
            )
        );
    }
    catch (error) {
        return toApiMutationFailureResponse(context, toError(error));
    }
}

interface PasswordResetLimits {
    readonly addressLimit: RateLimiterPolicy;
    readonly accountLimit: RateLimiterPolicy;
}

async function resetPasswordResponse(
    context: Context,
    dependencies: AuthPasswordRouteDependencies,
    limits: PasswordResetLimits
): Promise<Response> {
    try {
        const clientKey = readRequestClientKey(context.req);
        const refusal = () =>
            toApiMutationRateLimitResponse(
                context,
                'Too many attempts to reset a password',
                dependencies.rateLimits.windowMs
            );
        return await RateLimiter.tryToRunOrDefault<Response>(
            readRateLimiter('auth-password-reset-ip', clientKey, limits.addressLimit),
            async () => {
                const { requestId, traceId, body } = await readAuthMutationRequest(context);
                const username = readRequiredText(body, 'username');
                const code = readRequiredText(body, 'code');
                const newPassword = readRequiredText(body, 'newPassword');
                const accountKey = `${clientKey}:${normalizeAuthUsername(username)}`;
                return await RateLimiter.tryToRunOrDefault<Response>(
                    readRateLimiter('auth-password-reset-user', accountKey, limits.accountLimit),
                    async () =>
                        toJsonResponse(requireAuthMutationResult(
                            await dependencies.accounts.resetPassword({
                                requestId,
                                traceId,
                                username,
                                code,
                                newPassword
                            })
                        )),
                    refusal()
                );
            },
            refusal()
        );
    }
    catch (error) {
        return toApiMutationFailureResponse(context, toError(error));
    }
}

function readRequiredText(body: ApiMutationFailureJsonObject, property: string): string {
    const value = body[property];
    if (typeof value !== 'string') {
        throw new TypeError(`${property} must be a string`);
    }
    return value;
}
