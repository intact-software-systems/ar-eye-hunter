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
    const existing = findRateLimiter(namespace, key, policy);
    if (existing !== undefined) {
        return existing;
    }

    const nowEpochMs = Date.now();
    const owner = getNamespace(namespace, nowEpochMs);
    if (!hasRoomForLimiter(owner, nowEpochMs)) {
        return getSharedLimiter(owner, policy, nowEpochMs);
    }
    const limiter = new RateLimiter(policy, nowEpochMs);
    owner.limiters.latest(toLimiterKey(key, policy)).acceptAt(
        limiter,
        nowEpochMs,
        nowEpochMs + toRetentionMs(policy)
    );
    return limiter;
}

/** The key's own limiter when it has one. */
export function findRateLimiter(
    namespace: string,
    key: string,
    policy: RateLimiterPolicy
): RateLimiter | undefined {
    const limiters = namespaces.get(toNormalisedKey(namespace))?.limiters;
    const limiterKey = toLimiterKey(key, policy);
    const nowEpochMs = Date.now();
    const limiter = limiters?.readAt(limiterKey, nowEpochMs);
    if (limiters === undefined || limiter === undefined) {
        return undefined;
    }

    const entry = limiters.latest(limiterKey);
    const expiresAt = Math.max(entry.readExpiresAtEpochMs() ?? 0, nowEpochMs + toRetentionMs(policy));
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

function getNamespace(namespace: string, nowEpochMs: number): RateLimiterNamespace {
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
function hasRoomForLimiter({ limiters, refilledSweeps }: RateLimiterNamespace, nowEpochMs: number): boolean {
    if (limiters.size() >= MAX_RATE_LIMITERS_PER_NAMESPACE && refilledSweeps.allowAt(nowEpochMs)) {
        for (const [key, entry] of limiters.entriesView()) {
            const limiter = entry.peek();
            if (limiter === undefined || limiter.computeTokensAt(nowEpochMs) >= limiter.policy.maxNumberToAllow) {
                limiters.delete(key);
            }
        }
    }
    return limiters.size() < MAX_RATE_LIMITERS_PER_NAMESPACE;
}

function getSharedLimiter(
    { sharedWhenFull }: RateLimiterNamespace,
    policy: RateLimiterPolicy,
    nowEpochMs: number
): RateLimiter {
    const policyKey = toPolicyKey(policy);
    const limiter = sharedWhenFull.get(policyKey) ?? new RateLimiter(policy, nowEpochMs);
    sharedWhenFull.set(policyKey, limiter);
    return limiter;
}

function toRetentionMs(policy: RateLimiterPolicy): number {
    return Math.max(MINIMUM_RATE_LIMITER_RETENTION_MS, policy.timebasedFilterMs);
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
