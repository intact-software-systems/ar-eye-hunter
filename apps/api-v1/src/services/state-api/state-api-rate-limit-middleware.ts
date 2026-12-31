import type { Context, Next } from 'hono';
import type { ApiV1StateApiConfiguration } from '../../configuration/api-v1-configuration.ts';
import { toApiMutationRateLimitResponse } from '../../routes/api-mutation-route-failure.ts';
import { isClientStateMutationRoute } from '../../routes/is-client-state-mutation-route.ts';
import { createStateApiRequestQuota } from './state-api-request-quota.ts';

export type StateApiRateLimitMiddlewareOptions = Readonly<{
    configuration: ApiV1StateApiConfiguration;
    namespace?: string;
}>;

export function createStateApiRateLimitMiddleware(
    options: StateApiRateLimitMiddlewareOptions
): (c: Context, next: Next) => Promise<Response> {
    const { rateLimits } = options.configuration;
    const quota = createStateApiRequestQuota({ namespace: options.namespace ?? 'state-api', rateLimits });

    return async (c, next) => {
        const admission = quota.admit(c.req);
        if (admission === undefined) {
            return isClientStateMutationRoute(c.req.method, c.req.path)
                ? toApiMutationRateLimitResponse(c, 'Too many state API requests', rateLimits.windowMs)
                : c.json({ error: 'Too many state API requests' }, 429);
        }
        let response: Response | undefined;
        try {
            await next();
            response = c.res;
            return response;
        }
        finally {
            admission.settle(response);
        }
    };
}
