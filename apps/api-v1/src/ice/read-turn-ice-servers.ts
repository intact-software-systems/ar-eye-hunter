import { validateIceServers, type IceConfig } from '@shared/api/api-config.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type {
    ApiV1CloudflareIceConfiguration,
    ApiV1MeteredIceConfiguration,
    ApiV1MeteredTurnAccount
} from '../configuration/api-v1-configuration.ts';

/** Carries no provider text: an error body or a fetch message can repeat the request. */
export interface TurnProviderFailure {
    readonly provider: 'cloudflare' | 'metered';
    readonly reason: 'unusable-request' | 'network-error' | 'timeout' | 'malformed-response' | `http-${number}`;
}

export interface TurnProviderPorts {
    readonly fetchTurnProvider: (request: Request) => Promise<Response>;
    readonly onTurnProviderFailure: (failure: TurnProviderFailure) => void;
}

type TurnIceServersResult = Either<TurnProviderFailure, IceConfig['iceServers']>;

/** A relayed connection ends when its credentials do, so they outlast any play session that starts with them. */
const CLOUDFLARE_CREDENTIAL_TTL_SECONDS = 86_400;

/** A player's connection waits for this answer, and a provider that hangs must still leave time for the reserve. */
const TURN_PROVIDER_TIMEOUT_MS = 3_000;

/** Cloudflare's servers, or the Metered reserve when Cloudflare gives none. Every failure is reported; the last is returned. */
export async function readTurnIceServers(
    configuration: ApiV1CloudflareIceConfiguration | ApiV1MeteredIceConfiguration,
    ports: TurnProviderPorts
): Promise<TurnIceServersResult> {
    if (configuration.mode === 'metered') {
        return await readMeteredIceServers(configuration, ports);
    }
    const cloudflare = await readCloudflareIceServers(configuration, ports);

    return cloudflare.left !== undefined && configuration.reserve !== undefined
        ? await readMeteredIceServers(configuration.reserve, ports)
        : cloudflare;
}

/** https://developers.cloudflare.com/realtime/turn/generate-credentials/ */
async function readCloudflareIceServers(
    configuration: ApiV1CloudflareIceConfiguration,
    ports: TurnProviderPorts
): Promise<TurnIceServersResult> {
    const keyId = encodeURIComponent(configuration.keyId);

    return await readProviderIceServers({
        provider: 'cloudflare',
        createRequest: () =>
            new Request(`https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate-ice-servers`, {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${configuration.apiToken}`,
                    'content-type': 'application/json'
                },
                body: JSON.stringify({ ttl: CLOUDFLARE_CREDENTIAL_TTL_SECONDS }),
                signal: AbortSignal.timeout(TURN_PROVIDER_TIMEOUT_MS)
            }),
        toIceServers: (body) => isApiJsonObject(body) ? body.iceServers : undefined
    }, ports);
}

async function readMeteredIceServers(
    account: ApiV1MeteredTurnAccount,
    ports: TurnProviderPorts
): Promise<TurnIceServersResult> {
    return await readProviderIceServers({
        provider: 'metered',
        createRequest: () => {
            const url = new URL(`https://${account.appName}.metered.live/api/v1/turn/credentials`);
            url.searchParams.set('apiKey', account.apiKey);
            url.searchParams.set('region', account.region);
            return new Request(url, { signal: AbortSignal.timeout(TURN_PROVIDER_TIMEOUT_MS) });
        },
        toIceServers: (body) => body
    }, ports);
}

interface ProviderIceServersRequest {
    readonly provider: TurnProviderFailure['provider'];
    /** Throws when a configured value cannot stand in an address or a header. */
    readonly createRequest: () => Request;
    readonly toIceServers: (body: ApiJsonValue) => ApiJsonValue | undefined;
}

async function readProviderIceServers(
    { provider, createRequest, toIceServers }: ProviderIceServersRequest,
    ports: TurnProviderPorts
): Promise<TurnIceServersResult> {
    const fail = (reason: TurnProviderFailure['reason']): TurnIceServersResult => {
        const failure = { provider, reason };
        ports.onTurnProviderFailure(failure);
        return Either.ofLeft(failure);
    };
    let request: Request | undefined;
    try {
        request = createRequest();
        const response = await ports.fetchTurnProvider(request);
        if (!response.ok) {
            return fail(`http-${response.status}`);
        }
        const iceServers = toIceServers(await response.json() as ApiJsonValue);
        return Array.isArray(iceServers) && iceServers.length > 0 && validateIceServers(iceServers).length === 0
            ? Either.ofRight(iceServers as readonly ApiJsonValue[] & IceConfig['iceServers'])
            : fail('malformed-response');
    }
    catch (caught) {
        return fail(request === undefined ? 'unusable-request' : toFailureReason(toError(caught)));
    }
}

function toFailureReason(error: Error): TurnProviderFailure['reason'] {
    if (error instanceof SyntaxError) {
        return 'malformed-response';
    }
    return error.name === 'TimeoutError' ? 'timeout' : 'network-error';
}
