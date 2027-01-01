import type { ApiV1IceConfiguration, ApiV1MeteredTurnAccount } from '../configuration/api-v1-configuration.ts';
import type {
    ApiV1ConfigurationSecrets,
    ApiV1ConfigurationValueDecoder
} from '../configuration/decode-api-v1-configuration-values.ts';

export function decodeApiV1Ice(
    decoder: ApiV1ConfigurationValueDecoder,
    secrets: ApiV1ConfigurationSecrets
): ApiV1IceConfiguration {
    const mode = decoder.enumeration('ice.mode', ['local', 'metered', 'cloudflare'] as const);
    const cacheTtlMs = decoder.integer('ice.cacheTtlMs', 1);
    const rateLimit = {
        windowMs: decoder.integer('ice.rateLimit.windowMs', 1),
        requests: decoder.replicaLimitShare('ice.rateLimit.requests', 1)
    };
    const hasMeteredAccount = decoder.hasValue('ice.appName') || secrets.meteredApiKey !== undefined;
    if (mode === 'cloudflare') {
        return {
            mode,
            keyId: decoder.nonEmptyString('ice.keyId'),
            apiToken: decoder.requireSecret('cloudflareTurnApiToken', secrets.cloudflareTurnApiToken),
            reserve: hasMeteredAccount ? decodeMeteredTurnAccount(decoder, secrets) : undefined,
            cacheTtlMs,
            rateLimit
        };
    }
    reportUnusedCloudflareValues(decoder, secrets);
    if (mode === 'metered') {
        return { mode, ...decodeMeteredTurnAccount(decoder, secrets), cacheTtlMs, rateLimit };
    }
    reportUnusedMeteredValues(decoder, secrets);
    return { mode, cacheTtlMs, rateLimit };
}

function decodeMeteredTurnAccount(
    decoder: ApiV1ConfigurationValueDecoder,
    secrets: ApiV1ConfigurationSecrets
): ApiV1MeteredTurnAccount {
    return {
        appName: decoder.nonEmptyString('ice.appName'),
        apiKey: decoder.requireSecret('meteredApiKey', secrets.meteredApiKey),
        region: decoder.nonEmptyString('ice.region')
    };
}

function reportUnusedCloudflareValues(
    decoder: ApiV1ConfigurationValueDecoder,
    secrets: ApiV1ConfigurationSecrets
): void {
    if (decoder.hasValue('ice.keyId')) {
        decoder.invariant(
            'ice.keyId',
            'unused-cloudflare-key',
            'Only the cloudflare ICE mode accepts a Cloudflare TURN key.'
        );
    }
    if (secrets.cloudflareTurnApiToken !== undefined) {
        decoder.invariant(
            'ice.apiToken',
            'unused-cloudflare-token',
            'Only the cloudflare ICE mode accepts a Cloudflare TURN API token.'
        );
    }
}

function reportUnusedMeteredValues(
    decoder: ApiV1ConfigurationValueDecoder,
    secrets: ApiV1ConfigurationSecrets
): void {
    if (decoder.hasValue('ice.appName')) {
        decoder.invariant('ice.appName', 'local-ice-field', 'Local ICE does not accept a Metered provider app name.');
    }
    if (secrets.meteredApiKey !== undefined) {
        decoder.invariant('ice.apiKey', 'local-ice-api-key', 'Local ICE does not accept a Metered API key.');
    }
}
