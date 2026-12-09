import { RateLimiter } from '../resilience/rate-limiter.ts';
import { LatestRepository } from './LatestRepository.ts';

export namespace KeyedRateLimiter {
    export interface Limits {
        /** How long an empty bucket takes to refill its whole burst. */
        readonly refillWindowMs: number;
        readonly burst: number;
        /** The most keys held at once. */
        readonly maxKeys: number;
    }
}

/**
 * One token bucket a key, in memory. A key is held from its first spend until its bucket has refilled, and then
 * dropped; a dropped key starts full again, which is what it would hold by then anyway. At most `maxKeys` keys are
 * held: a new key past the bound gets no bucket, and no held key is evicted for it, since an evicted spent bucket
 * would hand its key a full one. So the keys together spend at most `maxKeys` bursts and then `maxKeys` refills.
 */
export class KeyedRateLimiter {
    readonly limits: KeyedRateLimiter.Limits;
    readonly #buckets = new LatestRepository<string, RateLimiter>({ evictsPerWindow: 0 });

    constructor(limits: KeyedRateLimiter.Limits) {
        assertKeyedRateLimiterLimits(limits);
        this.limits = limits;
    }

    /** How long until `allowAt` would spend `tokens` from the key's bucket; a key it holds no bucket for reads full. */
    computeWaitMsAt(key: string, nowEpochMs: number, tokens: number): number {
        return this.readBucketAt(key, nowEpochMs).computeWaitMsAt(nowEpochMs, tokens);
    }

    isHeldAt(key: string, nowEpochMs: number): boolean {
        return !this.#buckets.expiredAt(key, nowEpochMs);
    }

    /** Whether the key holds a bucket or one is free for it. */
    hasSlotAt(key: string, nowEpochMs: number): boolean {
        return this.isHeldAt(key, nowEpochMs) || this.getCountAt(nowEpochMs) < this.limits.maxKeys;
    }

    getCountAt(nowEpochMs: number): number {
        this.#buckets.deleteExpiredAt(nowEpochMs);
        return this.#buckets.size();
    }

    /** Spends `tokens` from the key's bucket when it has a slot and its bucket holds them; a refusal spends nothing. */
    allowAt(key: string, nowEpochMs: number, tokens: number): boolean {
        if (!this.hasSlotAt(key, nowEpochMs)) {
            return false;
        }
        const bucket = this.readBucketAt(key, nowEpochMs);
        if (!bucket.allowAt(nowEpochMs, tokens)) {
            return false;
        }
        this.#buckets.acceptAt({
            key,
            value: bucket,
            nowEpochMs,
            expireAtEpochMs: nowEpochMs + bucket.computeWaitMsAt(nowEpochMs, this.limits.burst)
        });
        return true;
    }

    private readBucketAt(key: string, nowEpochMs: number): RateLimiter {
        return this.#buckets.readAt(key, nowEpochMs) ??
            RateLimiter.initWithTs(this.limits.refillWindowMs, this.limits.burst, nowEpochMs);
    }
}

/** A caller passes figures its own validation accepted, so one that is not a positive integer is a wiring error. */
function assertKeyedRateLimiterLimits(limits: KeyedRateLimiter.Limits): void {
    for (const [figure, value] of Object.entries(limits)) {
        if (!Number.isSafeInteger(value) || value < 1) {
            throw new TypeError(`A keyed rate limiter requires ${figure} to be a positive integer, not ${value}.`);
        }
    }
}
