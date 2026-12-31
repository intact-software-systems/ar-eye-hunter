import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import { RateLimiter, RateLimiterPolicy } from '@shared/resilience/rate-limiter.ts';

/** A namespace holding this many limiters drops only refilled ones for a new key, and otherwise shares one limiter. */
export const MAX_RATE_LIMITERS_PER_NAMESPACE = 50_000;

const MINIMUM_RATE_LIMITER_RETENTION_MS = 10 * 60_000;
const RATE_LIMITER_CACHE_DELETE_EXPIRED_INTERVAL_MS = 60_000;
const REFILLED_LIMITER_SWEEP_INTERVAL_MS = 1_000;
const UNKNOWN_CLIENT_KEY = 'unknown';
const MAX_FORWARDED_CLIENT_KEY_LENGTH = 256;

type HeaderReader = Readonly<{
    header(name: string): string | undefined;
}>;

interface RateLimiterNamespace {
    readonly limiters: LatestRepository<string, RateLimiter>;
    /** By policy: the one limiter that every new key shares while the namespace is full. */
    readonly sharedWhenFull: Map<string, RateLimiter>;
    readonly refilledSweeps: RateLimiter;
}

/** Namespaces are named by code and never by a request, so their number is fixed. */
const namespaces = new Map<string, RateLimiterNamespace>();

/** The key's limiter, created on its first read. Being read keeps a limiter for at least ten minutes. */
export function readRateLimiter(
    namespace: string,
    key: string,
    policy: RateLimiterPolicy
): RateLimiter {
    const nowEpochMs = Date.now();
    const owner = getOrCreateNamespace(namespace, nowEpochMs);
    const limiterKey = toLimiterKey(key, policy);
    const existing = owner.limiters.readAt(limiterKey, nowEpochMs);
    if (existing === undefined && owner.limiters.size() >= MAX_RATE_LIMITERS_PER_NAMESPACE) {
        deleteRefilledLimitersWhenAllowed(owner, nowEpochMs);
        if (owner.limiters.size() >= MAX_RATE_LIMITERS_PER_NAMESPACE) {
            return getOrCreateSharedLimiter(owner, policy, nowEpochMs);
        }
    }

    const limiter = existing ?? new RateLimiter(policy, nowEpochMs);
    const entry = owner.limiters.latest(limiterKey);
    const retentionMs = Math.max(MINIMUM_RATE_LIMITER_RETENTION_MS, policy.timebasedFilterMs);
    const expiresAt = Math.max(entry.readExpiresAtEpochMs() ?? 0, nowEpochMs + retentionMs);
    entry.acceptAt(limiter, nowEpochMs, expiresAt);
    return limiter;
}

export function readRequestClientKey(request: HeaderReader): string {
    return readForwardedHeader(request, 'cf-connecting-ip') ??
        readForwardedHeader(request, 'x-real-ip') ??
        readForwardedHeader(request, 'x-forwarded-for') ??
        readForwardedHeader(request, 'forwarded') ??
        UNKNOWN_CLIENT_KEY;
}

/** The caller's forwarded client address, or undefined when no trusted reverse-proxy header names it. */
export function readRequestClientAddress(request: HeaderReader): string | undefined {
    const key = readRequestClientKey(request);
    return key === UNKNOWN_CLIENT_KEY ? undefined : key;
}

function getOrCreateNamespace(namespace: string, nowEpochMs: number): RateLimiterNamespace {
    const name = toNormalisedKey(namespace);
    const existing = namespaces.get(name);
    if (existing !== undefined) {
        return existing;
    }
    const created: RateLimiterNamespace = {
        limiters: new LatestRepository({ deleteExpiredIntervalMs: RATE_LIMITER_CACHE_DELETE_EXPIRED_INTERVAL_MS }),
        sharedWhenFull: new Map(),
        refilledSweeps: RateLimiter.initWithTs(REFILLED_LIMITER_SWEEP_INTERVAL_MS, 1, nowEpochMs)
    };
    namespaces.set(name, created);
    return created;
}

/** A refilled limiter answers as a new one does, so dropping it changes no caller's allowance. */
function deleteRefilledLimitersWhenAllowed(
    { limiters, refilledSweeps }: RateLimiterNamespace,
    nowEpochMs: number
): void {
    if (!refilledSweeps.allowAt(nowEpochMs)) {
        return;
    }
    for (const [key, entry] of limiters.entriesView()) {
        const limiter = entry.peek();
        if (limiter === undefined || limiter.computeTokensAt(nowEpochMs) >= limiter.policy.maxNumberToAllow) {
            limiters.delete(key);
        }
    }
}

function getOrCreateSharedLimiter(
    { sharedWhenFull }: RateLimiterNamespace,
    policy: RateLimiterPolicy,
    nowEpochMs: number
): RateLimiter {
    const policyKey = toPolicyKey(policy);
    const limiter = sharedWhenFull.get(policyKey) ?? new RateLimiter(policy, nowEpochMs);
    sharedWhenFull.set(policyKey, limiter);
    return limiter;
}

function toLimiterKey(key: string, policy: RateLimiterPolicy): string {
    return `${toPolicyKey(policy)}:${toNormalisedKey(key)}`;
}

function toPolicyKey(policy: RateLimiterPolicy): string {
    return `${policy.timebasedFilterMs}:${policy.maxNumberToAllow}`;
}

function readForwardedHeader(
    request: HeaderReader,
    headerName: string
): string | undefined {
    const raw = request.header(headerName);
    if (!raw) {
        return undefined;
    }

    const value = raw.split(',')[0]?.trim();
    return value && value.length > 0 ? value.slice(0, MAX_FORWARDED_CLIENT_KEY_LENGTH) : undefined;
}

function toNormalisedKey(key: string): string {
    const trimmed = key.trim().toLowerCase();
    return trimmed.length > 0 ? trimmed : UNKNOWN_CLIENT_KEY;
}
