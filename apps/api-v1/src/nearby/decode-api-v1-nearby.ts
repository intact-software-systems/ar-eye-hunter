import {
    requireExactKeys,
    requireOneOf,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import { decodeStateScope } from '@shared/api/state-types.ts';

import type { ApiV1NearbyConfiguration } from '../configuration/api-v1-configuration.ts';
import type { ApiV1ConfigurationValueDecoder } from '../configuration/decode-api-v1-configuration-values.ts';
import {
    isNearbyNetworkSecret,
    toCanonicalNearbyAddress,
    type NearbyNetworkPolicy
} from './read-nearby-network.ts';

export function decodeApiV1Nearby(
    raw: string | undefined,
    decoder: ApiV1ConfigurationValueDecoder
): ApiV1NearbyConfiguration | null {
    if (raw === undefined) {
        return null;
    }
    try {
        const nearby = requireRecord(JSON.parse(raw), 'Nearby');
        requireExactKeys(nearby, ['scopes', 'policy'], 'Nearby');
        if (!Array.isArray(nearby.scopes) || nearby.scopes.length === 0) {
            throw new TypeError('Nearby requires an explicit scope list.');
        }
        const scopes = nearby.scopes.map(decodeStateScope);
        if (new Set(scopes.map((scope) => JSON.stringify(scope))).size !== scopes.length) {
            throw new TypeError('Duplicate nearby scope.');
        }
        return { scopes, policy: decodeNearbyPolicy(nearby.policy) };
    }
    catch {
        decoder.secretIssue('nearby', 'invalid-secret', 'Invalid nearby discovery configuration.');
        return null;
    }
}

function decodeNearbyPolicy(value: unknown): NearbyNetworkPolicy {
    const policy = requireRecord(value, 'Nearby network');
    const mode = requireOneOf(policy.mode, ['direct', 'trusted-proxy'], 'Nearby ingress');
    const secret = policy.secret;
    requireString(secret, 'Nearby secret');
    if (!isNearbyNetworkSecret(secret)) {
        throw new TypeError('Invalid nearby secret.');
    }
    if (mode === 'direct') {
        requireExactKeys(policy, ['mode', 'secret'], 'Direct ingress');
        return { mode, secret };
    }
    requireExactKeys(policy, ['mode', 'secret', 'trustedProxyAddresses'], 'Trusted proxy');
    if (!Array.isArray(policy.trustedProxyAddresses) || policy.trustedProxyAddresses.length === 0) {
        throw new TypeError('Expected trusted proxy addresses.');
    }
    const observed = new Set<string>();
    const trustedProxyAddresses: string[] = [];
    for (const address of policy.trustedProxyAddresses) {
        requireString(address, 'Trusted proxy address');
        const canonical = toCanonicalNearbyAddress(address);
        if (!canonical || observed.has(canonical)) {
            throw new TypeError('Invalid or duplicate trusted proxy address.');
        }
        observed.add(canonical);
        trustedProxyAddresses.push(address);
    }
    return { mode, secret, trustedProxyAddresses };
}
