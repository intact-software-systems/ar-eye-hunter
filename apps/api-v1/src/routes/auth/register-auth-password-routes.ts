import type { Context, Hono } from 'hono';

import { readRateLimiter } from '@shared-server/http/rate-limit-service.ts';
import type { AppAuthInboxService } from '@shared-server/rallar-system/auth/inbox/app-auth-inbox-service.ts';
import type { ApiMutationFailureJsonObject } from '@shared/api/mutation/api-mutation-failure.ts';
import { RateLimiter, RateLimiterPolicy } from '@shared/resilience/rate-limiter.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { ApiV1AuthenticationConfiguration } from '../../configuration/api-v1-configuration.ts';
import { toApiMutationFailureResponse, toApiMutationRateLimitResponse } from '../api-mutation-route-failure.ts';
import type { ConfigRouteDependencies } from '../config-route.ts';
import { readAuthMutationRequest, requireAuthMutationResult, toJsonResponse } from './auth-mutation-route-support.ts';

export interface AuthPasswordRouteDependencies {
    readonly accounts: Pick<AppAuthInboxService, 'changePassword'>;
    readonly requireApiAuthSession: ConfigRouteDependencies['requireApiAuthSession'];
    /** The limits of a login: these requests prove a secret as a login does. */
    readonly rateLimits: Pick<ApiV1AuthenticationConfiguration['rateLimits'], 'windowMs' | 'loginUsername'>;
}

export function registerAuthPasswordRoutes(app: Hono, dependencies: AuthPasswordRouteDependencies): void {
    const { windowMs, loginUsername } = dependencies.rateLimits;
    const accountLimit = new RateLimiterPolicy(windowMs, loginUsername);
    app.post(
        '/api/auth/password/change/requests/:requestId',
        (context) => changePasswordResponse(context, dependencies, accountLimit)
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

function readRequiredText(body: ApiMutationFailureJsonObject, property: string): string {
    const value = body[property];
    if (typeof value !== 'string') {
        throw new TypeError(`${property} must be a string`);
    }
    return value;
}
