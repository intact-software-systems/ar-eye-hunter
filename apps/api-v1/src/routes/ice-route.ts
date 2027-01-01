import { readRateLimiter } from '@shared-server/http/rate-limit-service.ts';
import { IceConfig } from '@shared/api/api-config.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { LoanedValue } from '@shared/cache/LoanedValue.ts';
import { RateLimiter, RateLimiterPolicy } from '@shared/resilience/rate-limiter.ts';
import { Hono } from 'hono';
import type { ApiV1IceConfiguration } from '../configuration/api-v1-configuration.ts';
import { readTurnIceServers, type TurnProviderPorts } from '../ice/read-turn-ice-servers.ts';
import { toAuthErrorResponse } from '../services/request-auth-service.ts';

// The credentials outlive the API's cache window by at least this margin, so a caller always gets a configuration it can still use after the response reaches it.
const ICE_MIN_ADVERTISED_VALIDITY_MS = 30_000;

/** Carries a failed read through the cache, which keeps only values. */
class IceServersUnavailableError extends Error {}

function toJsonResponse<T>(data: T, status = 200): Response {
    return Response.json(
        data,
        {
            status: status,
            headers: { 'content-type': 'application/json' }
        }
    );
}

export interface RegisterIceRoutesInput extends TurnProviderPorts {
    readonly requireApiAuthSession: (
        request: Readonly<{ header(name: string): string | undefined; }>
    ) => Promise<AuthSession>;
    readonly configuration: ApiV1IceConfiguration;
    readonly nowEpochMs: () => number;
}

export function registerIceRoutes(app: Hono, input: RegisterIceRoutesInput): void {
    const rateLimit = new RateLimiterPolicy(
        input.configuration.rateLimit.windowMs,
        input.configuration.rateLimit.requests
    );
    const cache = new LoanedValue<IceConfig>(
        () => readFreshIceConfig(input),
        {
            ttlMs: input.configuration.cacheTtlMs,
            isValid: (value) => value.expiresAtEpochMs > input.nowEpochMs()
        }
    );
    app.get(
        '/api/webrtc/ice',
        async (c) => {
            try {
                const authSession = await input.requireApiAuthSession(c.req);

                return await RateLimiter.tryToRunOrDefault<Response>(
                    readRateLimiter('webrtc-ice', authSession.clientId, rateLimit),
                    async () => await readIceConfig(cache, input.nowEpochMs),
                    c.json({ error: 'Too many ICE configuration requests' }, 429)
                );
            }
            catch (error) {
                if (error instanceof Error && error.message.startsWith('Unauthorized:')) {
                    return toAuthErrorResponse(c, error);
                }
                throw error;
            }
        }
    );
}

async function readIceConfig(
    cache: LoanedValue<IceConfig>,
    nowEpochMs: () => number
): Promise<Response> {
    try {
        return toJsonResponse<IceConfig>(toAdvertisedIceConfig(await cache.get(), nowEpochMs()));
    }
    catch (error) {
        if (error instanceof IceServersUnavailableError) {
            return toJsonResponse({ error: 'ICE configuration is temporarily unavailable' }, 502);
        }

        throw error;
    }
}

async function readFreshIceConfig(input: RegisterIceRoutesInput): Promise<IceConfig> {
    const { configuration, nowEpochMs } = input;
    if (configuration.mode === 'local') {
        return createLocalIceConfig(configuration.cacheTtlMs, nowEpochMs());
    }

    return (await readTurnIceServers(configuration, input)).fold(
        () => {
            throw new IceServersUnavailableError();
        },
        (iceServers) => ({ iceServers, expiresAtEpochMs: nowEpochMs() + configuration.cacheTtlMs })
    );
}

function toAdvertisedIceConfig(cached: IceConfig, nowEpochMs: number): IceConfig {
    return {
        iceServers: cached.iceServers,
        expiresAtEpochMs: Math.max(cached.expiresAtEpochMs, nowEpochMs + ICE_MIN_ADVERTISED_VALIDITY_MS)
    };
}

export function createLocalIceConfig(
    cacheTtlMs: number,
    nowEpochMs = Date.now()
): IceConfig {
    return {
        iceServers: [],
        expiresAtEpochMs: nowEpochMs + cacheTtlMs
    };
}
