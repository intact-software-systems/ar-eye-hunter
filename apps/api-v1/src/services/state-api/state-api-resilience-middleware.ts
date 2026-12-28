import { Temporal } from '@js-temporal/polyfill';
import { CircuitBreaker, CircuitBreakerPolicy } from '@shared/resilience/circuit-breaker.ts';
import type { Context, Next } from 'hono';
import type { ApiV1StateApiConfiguration } from '../../configuration/api-v1-configuration.ts';
import {
    toApiMutationRateLimitResponse,
    toApiMutationUnavailableResponse
} from '../../routes/api-mutation-route-failure.ts';
import { isClientStateMutationRoute } from '../../routes/is-client-state-mutation-route.ts';
import { createStateApiRequestQuota } from './state-api-request-quota.ts';

export type StateApiResilienceMiddlewareOptions = Readonly<{
    configuration: ApiV1StateApiConfiguration;
    namespace?: string;
}>;

export function createStateApiResilienceMiddleware(
    options: StateApiResilienceMiddlewareOptions
): (c: Context, next: Next) => Promise<Response> {
    const { rateLimits } = options.configuration;
    const quota = createStateApiRequestQuota({ namespace: options.namespace ?? 'state-api', rateLimits });
    const circuitBreaker = createStateApiCircuitBreaker(options.configuration);

    return async (c, next) => {
        const isClientMutation = isClientStateMutationRoute(c.req.method, c.req.path);
        const admission = quota.admit(c.req);
        if (admission === undefined) {
            return isClientMutation
                ? toApiMutationRateLimitResponse(c, 'Too many state API requests', rateLimits.windowMs)
                : c.json({ error: 'Too many state API requests' }, 429);
        }

        const result = await CircuitBreaker.tryToRun<Response>(
            circuitBreaker,
            async () => {
                await next();
                return c.res;
            },
            (response) => response.status < 500
        );
        admission.settle(result.right);
        return result.fold(
            () =>
                isClientMutation
                    ? toApiMutationUnavailableResponse(c, 'State API is temporarily unavailable')
                    : c.json({ error: 'State API is temporarily unavailable' }, 503),
            (response) => response
        );
    };
}

function createStateApiCircuitBreaker(
    configuration: ApiV1StateApiConfiguration
): CircuitBreaker {
    return CircuitBreaker.create(
        new CircuitBreakerPolicy(
            configuration.circuitBreaker.failureThreshold,
            Temporal.Duration.from({ milliseconds: configuration.circuitBreaker.openDurationMs }),
            Temporal.Duration.from({ milliseconds: configuration.circuitBreaker.resetDurationMs }),
            Temporal.Duration.from({ milliseconds: configuration.circuitBreaker.samplingDurationMs })
        )
    );
}
