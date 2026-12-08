import { describe, expect, it } from 'vitest';

import { KeyedRateLimiter } from '@shared/resilience/rate-limiting/keyed-rate-limiter.ts';

const T0 = 1_791_883_286_000;
/** Two a second with a burst of four: one token every 500 ms, the whole burst in 2 s. */
const LIMITS: KeyedRateLimiter.Limits = { refillWindowMs: 2_000, burst: 4, maxKeys: 2 };

describe('KeyedRateLimiter', () => {
    it('gives each key a bucket of its own, which refills on its own', () => {
        const limiter = new KeyedRateLimiter(LIMITS);

        expect(spend(limiter, 'a', 4)).toEqual([true, true, true, true]);
        expect(limiter.allowAt('a', T0, 1)).toBe(false);
        expect(limiter.allowAt('b', T0, 1)).toBe(true);
        expect(limiter.computeWaitMsAt('a', T0, 1)).toBe(500);
        expect(limiter.allowAt('a', T0 + 500, 1)).toBe(true);
    });

    it('reads a key it holds no bucket for as a full bucket, and spends nothing to read', () => {
        const limiter = new KeyedRateLimiter(LIMITS);

        expect(limiter.computeWaitMsAt('unseen', T0, 4)).toBe(0);
        expect(limiter.computeWaitMsAt('unseen', T0, 5)).toBe(Number.POSITIVE_INFINITY);
        expect(limiter.isHeldAt('unseen', T0)).toBe(false);
        expect(limiter.getCountAt(T0)).toBe(0);
    });

    it('holds a key from its first spend until its bucket has refilled, and then counts it no more', () => {
        const limiter = new KeyedRateLimiter(LIMITS);
        limiter.allowAt('a', T0, 2);

        expect(limiter.isHeldAt('a', T0 + 999)).toBe(true);
        expect(limiter.getCountAt(T0 + 999)).toBe(1);
        expect(limiter.isHeldAt('a', T0 + 1_000)).toBe(false);
        expect(limiter.getCountAt(T0 + 1_000)).toBe(0);
    });

    it('gives a new key past its bound no slot and evicts no held key for it', () => {
        const limiter = new KeyedRateLimiter(LIMITS);
        spend(limiter, 'a', 4);
        limiter.allowAt('b', T0, 1);

        expect(limiter.hasSlotAt('c', T0)).toBe(false);
        expect(limiter.allowAt('c', T0, 1)).toBe(false);
        expect(limiter.isHeldAt('a', T0)).toBe(true);
        expect(limiter.isHeldAt('c', T0)).toBe(false);
        expect(limiter.getCountAt(T0)).toBe(2);
        expect(limiter.hasSlotAt('a', T0)).toBe(true);
    });

    it('keeps a spent key\'s bucket spent after another key was refused a slot', () => {
        const limiter = new KeyedRateLimiter(LIMITS);
        spend(limiter, 'a', 4);
        limiter.allowAt('b', T0, 1);
        limiter.allowAt('c', T0, 1);

        expect(limiter.allowAt('a', T0 + 1, 1)).toBe(false);
        expect(limiter.computeWaitMsAt('a', T0 + 1, 1)).toBe(499);
    });

    it('gives a new key the slot of a key whose bucket has refilled', () => {
        const limiter = new KeyedRateLimiter(LIMITS);
        limiter.allowAt('a', T0, 1);
        spend(limiter, 'b', 4);

        expect(limiter.allowAt('c', T0 + 499, 1)).toBe(false);
        expect(limiter.allowAt('c', T0 + 500, 1)).toBe(true);
        expect(limiter.isHeldAt('b', T0 + 500)).toBe(true);
    });

    it('refuses figures that are not positive integers', () => {
        expect(() => new KeyedRateLimiter({ ...LIMITS, maxKeys: 0 })).toThrow(/maxKeys/);
        expect(() => new KeyedRateLimiter({ ...LIMITS, burst: 1.5 })).toThrow(/burst/);
    });
});

function spend(limiter: KeyedRateLimiter, key: string, count: number): readonly boolean[] {
    return Array.from({ length: count }, () => limiter.allowAt(key, T0, 1));
}
