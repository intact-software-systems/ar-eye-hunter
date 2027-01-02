import { isIP } from 'node:net';

import { hmacSha256Hex } from '@shared-server/rallar-system/group-state/mutation/group-state-crypto.ts';
import type { NearbyNetworks } from '@shared-server/rallar-system/nearby/nearby-command.ts';
import { NEARBY_LEASE_MS } from '@shared-server/rallar-system/nearby/nearby-storage.ts';
import type { StateScope } from '@shared/api/state-types.ts';

export type NearbyNetworkPolicy =
    | { readonly mode: 'direct'; readonly secret: string; }
    | { readonly mode: 'trusted-proxy'; readonly secret: string; readonly trustedProxyAddresses: readonly string[]; };

export interface NearbyNetworkInput {
    readonly scope: StateScope;
    readonly peerAddress: string | undefined;
    readonly headers: Headers;
    readonly policy: NearbyNetworkPolicy | undefined;
    readonly nowEpochMs: number;
}

const NETWORK_ROTATION_MS = 3_600_000;

export async function readNearbyNetworks(input: NearbyNetworkInput): Promise<NearbyNetworks | undefined> {
    const leaseStart = Math.max(0, input.nowEpochMs - NEARBY_LEASE_MS);
    const [current, previous] = await Promise.all([
        readNearbyNetwork(input),
        readNearbyNetwork({ ...input, nowEpochMs: leaseStart })
    ]);
    return current && previous ? { current, previous } : undefined;
}

export async function readNearbyNetwork(input: NearbyNetworkInput): Promise<string | undefined> {
    const { policy, scope, nowEpochMs } = input;
    if (!policy || !isNearbyNetworkSecret(policy.secret) || !Number.isSafeInteger(nowEpochMs) || nowEpochMs < 0) {
        return undefined;
    }
    const peer = toCanonicalNearbyAddress(input.peerAddress);
    if (!peer) {
        return undefined;
    }
    const address = resolveVisitorAddress(peer, input.headers, policy);
    if (!address) {
        return undefined;
    }
    const hour = Math.floor(nowEpochMs / NETWORK_ROTATION_MS);
    return hmacSha256Hex(
        policy.secret,
        JSON.stringify(['nearby', scope.applicationId, scope.workspaceId, hour, address])
    );
}

function resolveVisitorAddress(peer: string, headers: Headers, policy: NearbyNetworkPolicy): string | undefined {
    // Cloudflare marks every request a Worker sends. Its address is the Worker's, shared by unrelated visitors.
    if (headers.has('cf-worker')) {
        return undefined;
    }
    if (policy.mode === 'direct') {
        const forwarded = ['x-forwarded-for', 'forwarded', 'x-real-ip', 'cf-connecting-ip'].some((name) =>
            headers.has(name)
        );
        return forwarded ? undefined : peer;
    }
    if (!policy.trustedProxyAddresses.some((proxy) => toCanonicalNearbyAddress(proxy) === peer)) {
        return undefined;
    }
    // The trusted proxy must overwrite X-Forwarded-For. Reject chains rather than guessing a hop.
    return toCanonicalNearbyAddress(headers.get('x-forwarded-for') ?? undefined);
}

export function isNearbyNetworkSecret(secret: string): boolean {
    return secret.trim() === secret && secret.length >= 32;
}

export function toCanonicalNearbyAddress(address: string | undefined): string | undefined {
    if (!address || address.length > 45 || address.includes('%')) {
        return undefined;
    }
    const family = isIP(address);
    if (family === 0) {
        return undefined;
    }
    // Use the URL serializer for IPv6 compression, including mapped IPv4 from dual-stack listeners.
    const ipv6 = family === 4 ? '::ffff:' + address : address;
    const canonical = URL.parse('http://[' + ipv6 + ']/')?.hostname;
    return canonical === '[::]' || canonical === '[::ffff:0:0]' ? undefined : canonical;
}
