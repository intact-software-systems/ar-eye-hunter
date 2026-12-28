import { RateLimiter } from '@shared/resilience/rate-limiter.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('RateLimiter', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it('enforces rate limiting and returns defaults when a run is blocked', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

        const limiter = RateLimiter.init(100, 2);

        expect(limiter.allow()).toBe(true);
        expect(limiter.allow()).toBe(true);
        expect(limiter.allow()).toBe(false);

        await expect(
            RateLimiter.tryToRunOrDefault(limiter, async () => 5, 9)
        ).resolves.toBe(9);

        vi.setSystemTime(new Date('2026-01-01T00:00:00.150Z'));

        expect(limiter.allow()).toBe(true);
        await expect(
            RateLimiter.tryToRunOrDefault(limiter, async () => 7, 9)
        ).resolves.toBe(7);
    });

    it('runs the fallback supplier when rate limiting blocks a run', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

        const limiter = RateLimiter.init(100, 1);
        const ran: string[] = [];
        const supplier = async () => {
            ran.push('supplier');
            return 'allowed';
        };
        const fallback = async () => {
            ran.push('fallback');
            return 'blocked';
        };

        await expect(
            RateLimiter.tryToRunOrElse(limiter, supplier, fallback)
        ).resolves.toBe('allowed');
        await expect(
            RateLimiter.tryToRunOrElse(limiter, supplier, fallback)
        ).resolves.toBe('blocked');

        expect(ran).toEqual(['supplier', 'fallback']);
    });
});

describe('RateLimiter at a given time', () => {
    it('answers whether it allows at a given time without spending its allowance', () => {
        const limiter = RateLimiter.initWithTs(100, 1, 1_000);

        expect(limiter.isAllowedAt(1_000)).toBe(true);
        expect(limiter.isAllowedAt(1_000)).toBe(true);
        expect(limiter.allowAt(1_010)).toBe(true);
        expect(limiter.isAllowedAt(1_050)).toBe(false);
        expect(limiter.isAllowedAt(1_200)).toBe(true);
    });

    // A clock that stepped back behind the limiter's creation must read as its creation, not throw.
    it('reads a time before its creation as its creation', () => {
        const limiter = RateLimiter.initWithTs(100, 1, 1_000);

        expect(limiter.isAllowedAt(0)).toBe(true);
        expect(limiter.allowAt(0)).toBe(true);
        expect(limiter.isAllowedAt(0)).toBe(false);
        expect(limiter.allowAt(999)).toBe(false);
    });
});

describe('RateLimiter as a token bucket', () => {
    const t0 = 1_791_883_286_000;
    const lateJitterMs = [0, 7, 25, 3, 18, 11, 0, 22, 5, 14];

    function countAdmitted(limiter: RateLimiter, instants: readonly number[]): number {
        return instants.filter((instant) => limiter.allowAt(instant)).length;
    }

    function toJitteredGrid(sendCount: number): number[] {
        return Array.from({ length: sendCount }, (_, index) => t0 + index * 50 + lateJitterMs[index % lateJitterMs.length]!);
    }

    it('admits every send of a 20 Hz stream with late timer jitter at a limit of 20 per second', () => {
        const limiter = RateLimiter.initWithTs(1_000, 20, t0);

        expect(countAdmitted(limiter, toJitteredGrid(600))).toBe(600);
    });

    it('admits every send of a 20 Hz stream that stalls 300 ms and then catches up', () => {
        const limiter = RateLimiter.initWithTs(1_000, 20, t0);
        const instants = toJitteredGrid(600);
        const stallEndMs = t0 + 200 * 50 + 300;
        for (let offset = 0; offset < 6; offset++) {
            instants[200 + offset] = stallEndMs + offset * 2;
        }

        expect(countAdmitted(limiter, instants)).toBe(600);
    });

    it('caps a sustained 40 Hz stream at the declared rate plus one full bucket', () => {
        const limiter = RateLimiter.initWithTs(1_000, 20, t0);
        const admitted = countAdmitted(limiter, Array.from({ length: 400 }, (_, index) => t0 + index * 25));

        expect(admitted).toBeGreaterThanOrEqual(200);
        expect(admitted).toBeLessThanOrEqual(20 + 200);
    });

    it('admits one full bucket in a burst and refills it at the declared rate', () => {
        const limiter = RateLimiter.initWithTs(1_000, 20, t0);

        expect(countAdmitted(limiter, Array.from({ length: 25 }, () => t0))).toBe(20);
        expect(countAdmitted(limiter, Array.from({ length: 25 }, () => t0 + 500))).toBe(10);
    });

    it('admits exactly one per window at a limit of one', () => {
        const limiter = RateLimiter.initWithTs(1_000, 1, t0);

        expect(limiter.allowAt(t0)).toBe(true);
        expect(limiter.allowAt(t0 + 999)).toBe(false);
        expect(limiter.allowAt(t0 + 1_000)).toBe(true);
    });

    it('neither refills nor throws on a clock that steps back behind its last call', () => {
        const limiter = RateLimiter.initWithTs(1_000, 2, t0);

        expect(limiter.allowAt(t0 + 5_000)).toBe(true);
        expect(limiter.allowAt(t0 + 5_000)).toBe(true);
        expect(limiter.allowAt(t0 + 4_000)).toBe(false);
        expect(limiter.isAllowedAt(t0 + 4_999)).toBe(false);
        expect(limiter.allowAt(t0 + 5_500)).toBe(true);
        expect(limiter.allowAt(t0 + 5_500)).toBe(false);
    });

    it('holds no more than one full bucket after hours idle', () => {
        const limiter = RateLimiter.initWithTs(1_000, 20, t0);
        const afterHoursMs = t0 + 5 * 60 * 60_000;

        expect(countAdmitted(limiter, Array.from({ length: 30 }, () => afterHoursMs))).toBe(20);
    });

    it('spends nothing on repeated refusals and admits again at the refill boundary, not one millisecond earlier', () => {
        const limiter = RateLimiter.initWithTs(1_000, 20, t0);

        expect(countAdmitted(limiter, Array.from({ length: 20 }, () => t0))).toBe(20);
        expect(countAdmitted(limiter, [t0 + 10, t0 + 20, t0 + 30])).toBe(0);
        expect(limiter.allowAt(t0 + 49)).toBe(false);
        expect(limiter.allowAt(t0 + 50)).toBe(true);
        expect(limiter.allowAt(t0 + 50)).toBe(false);
    });

    it('answers isAllowedAt without spending a token', () => {
        const limiter = RateLimiter.initWithTs(1_000, 2, t0);

        for (let check = 0; check < 5; check++) {
            expect(limiter.isAllowedAt(t0)).toBe(true);
        }
        expect(countAdmitted(limiter, [t0, t0, t0])).toBe(2);
        expect(limiter.isAllowedAt(t0 + 499)).toBe(false);
        expect(limiter.isAllowedAt(t0 + 500)).toBe(true);
        expect(limiter.isAllowedAt(t0 + 500)).toBe(true);
    });
});

describe('RateLimiter spending several tokens', () => {
    const t0 = 1_791_883_286_000;

    it('spends a cost only when the bucket holds all of it, and a refused cost spends nothing', () => {
        const limiter = RateLimiter.initWithTs(1_000, 10, t0);

        expect(limiter.allowAt(t0, 4)).toBe(true);
        expect(limiter.allowAt(t0, 7)).toBe(false);
        expect(limiter.allowAt(t0, 6)).toBe(true);
        expect(limiter.allowAt(t0, 1)).toBe(false);
    });

    it('states how long a cost waits for its refill, and admits it then and not one millisecond earlier', () => {
        const limiter = RateLimiter.initWithTs(1_000, 10, t0);
        expect(limiter.allowAt(t0, 10)).toBe(true);

        expect(limiter.computeWaitMsAt(t0, 5)).toBe(500);
        expect(limiter.computeWaitMsAt(t0 + 200, 5)).toBe(300);
        expect(limiter.allowAt(t0 + 499, 5)).toBe(false);
        expect(limiter.computeWaitMsAt(t0 + 500, 5)).toBe(0);
        expect(limiter.allowAt(t0 + 500, 5)).toBe(true);
    });

    it('waits from its last refill on a clock that stepped back behind it', () => {
        const limiter = RateLimiter.initWithTs(1_000, 10, t0);
        expect(limiter.allowAt(t0 + 1_000, 10)).toBe(true);

        expect(limiter.computeWaitMsAt(t0 + 400, 2)).toBe(800);
    });

    it('never admits a cost above its capacity, however long it waits', () => {
        const limiter = RateLimiter.initWithTs(1_000, 10, t0);

        expect(limiter.computeWaitMsAt(t0, 11)).toBe(Number.POSITIVE_INFINITY);
        expect(limiter.allowAt(t0 + 5 * 60 * 60_000, 11)).toBe(false);
        expect(limiter.allowAt(t0 + 5 * 60 * 60_000, 10)).toBe(true);
    });
});

describe('RateLimiter refusing a cost that is no finite number of at least zero', () => {
    const t0 = 1_791_883_286_000;

    it('refuses a NaN or negative cost, spends and refunds nothing, and never states a wait for it', () => {
        const limiter = RateLimiter.initWithTs(1_000, 10, t0);

        expect(limiter.allowAt(t0, Number.NaN)).toBe(false);
        expect(limiter.allowAt(t0, 11)).toBe(false);
        expect(limiter.allowAt(t0, 10)).toBe(true);
        expect(limiter.allowAt(t0, -5)).toBe(false);
        expect(limiter.allowAt(t0, 5)).toBe(false);
        expect(limiter.allowAt(t0, Number.POSITIVE_INFINITY)).toBe(false);

        expect(limiter.computeWaitMsAt(t0, Number.NaN)).toBe(Number.POSITIVE_INFINITY);
        expect(limiter.computeWaitMsAt(t0, -5)).toBe(Number.POSITIVE_INFINITY);
    });
});

describe('RateLimiter reading the tokens it holds', () => {
    const t0 = 1_791_883_286_000;

    it('reads its tokens at an instant without spending, refilled since its last spend and never above its capacity', () => {
        const limiter = RateLimiter.initWithTs(1_000, 10, t0);
        expect(limiter.computeTokensAt(t0)).toBe(10);
        expect(limiter.allowAt(t0, 4)).toBe(true);

        expect(limiter.computeTokensAt(t0)).toBe(6);
        expect(limiter.computeTokensAt(t0)).toBe(6);
        expect(limiter.computeTokensAt(t0 + 250)).toBe(8.5);
        expect(limiter.computeTokensAt(t0 + 5_000)).toBe(10);
    });
});

describe('RateLimiter given tokens back', () => {
    const t0 = 1_791_883_286_000;

    it('holds a returned spend again, and never more than its capacity', () => {
        const limiter = RateLimiter.initWithTs(1_000, 10, t0);
        expect(limiter.allowAt(t0, 10)).toBe(true);

        limiter.giveBackAt(t0, 4);
        expect(limiter.computeTokensAt(t0)).toBe(4);

        limiter.giveBackAt(t0 + 500, 4);
        expect(limiter.computeTokensAt(t0 + 500)).toBe(10);
    });

    it('takes nothing for an amount that is no number of at least 0', () => {
        const limiter = RateLimiter.initWithTs(1_000, 10, t0);
        expect(limiter.allowAt(t0, 5)).toBe(true);

        limiter.giveBackAt(t0, -5);
        limiter.giveBackAt(t0, Number.NaN);

        expect(limiter.computeTokensAt(t0)).toBe(5);
    });
});
