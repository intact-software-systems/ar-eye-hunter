export class RateLimiterPolicy {
    public readonly timebasedFilterMs: number;
    public readonly maxNumberToAllow: number;

    constructor(
        timebasedFilterMs: number,
        maxNumberToAllow: number
    ) {
        this.timebasedFilterMs = timebasedFilterMs;
        this.maxNumberToAllow = maxNumberToAllow;
    }
}

export class RateLimiter {
    public readonly policy: RateLimiterPolicy;
    /** Tokens scaled by `timebasedFilterMs`, so integer instants refill without rounding drift. */
    private scaledTokens: number;
    private refilledAtMs: number;

    constructor(policy: RateLimiterPolicy, createdTs: number) {
        this.policy = policy;
        this.scaledTokens = this.toScaledCapacity();
        this.refilledAtMs = createdTs;
    }

    static init(timebasedFilterMs: number, maxNumberToAllow: number): RateLimiter {
        return RateLimiter.initWithTs(timebasedFilterMs, maxNumberToAllow, Date.now());
    }

    static initWithTs(
        timebasedFilterMs: number,
        maxNumberToAllow: number,
        createdTs: number
    ): RateLimiter {
        return new RateLimiter(new RateLimiterPolicy(timebasedFilterMs, maxNumberToAllow), createdTs);
    }

    static async tryToRunOrDefault<T>(
        rateLimiter: RateLimiter,
        supplier: () => Promise<T>,
        defaultValue: T
    ): Promise<T> {
        if (!rateLimiter.allow()) {
            return defaultValue;
        }
        return await supplier();
    }

    static async tryToRunOrElse<T>(
        rateLimiter: RateLimiter,
        supplier: () => Promise<T>,
        orElse: () => Promise<T>
    ): Promise<T> {
        if (!rateLimiter.allow()) {
            return await orElse();
        }

        return await supplier();
    }

    allow(): boolean {
        return this.allowAt(Date.now());
    }

    /** Spends `tokens` when the bucket holds all of them; a refused spend, and a cost that is no number of at least 0, takes nothing. */
    allowAt(nowEpochMs: number, tokens: number = 1): boolean {
        this.scaledTokens = this.computeScaledTokensAt(nowEpochMs);
        this.refilledAtMs = Math.max(nowEpochMs, this.refilledAtMs);
        const scaledCost = tokens * this.policy.timebasedFilterMs;
        if (!(tokens >= 0) || this.scaledTokens < scaledCost) {
            return false;
        }

        this.scaledTokens -= scaledCost;
        return true;
    }

    /** Returns `tokens` that `allowAt` spent, up to the bucket's capacity; an amount that is no number of at least 0 returns nothing. */
    giveBackAt(nowEpochMs: number, tokens: number = 1): void {
        if (!(tokens >= 0)) {
            return;
        }
        const scaledReturn = tokens * this.policy.timebasedFilterMs;
        this.scaledTokens = Math.min(this.toScaledCapacity(), this.computeScaledTokensAt(nowEpochMs) + scaledReturn);
        this.refilledAtMs = Math.max(nowEpochMs, this.refilledAtMs);
    }

    /** How long until `allowAt` would spend `tokens`, without spending: 0 now, `Infinity` for a cost it never spends. */
    computeWaitMsAt(nowEpochMs: number, tokens: number): number {
        if (!(tokens >= 0) || tokens > this.policy.maxNumberToAllow) {
            return Number.POSITIVE_INFINITY;
        }
        const missingScaledTokens = tokens * this.policy.timebasedFilterMs - this.computeScaledTokensAt(nowEpochMs);
        if (missingScaledTokens <= 0) {
            return 0;
        }
        const refillStartsInMs = Math.max(nowEpochMs, this.refilledAtMs) - nowEpochMs;
        return refillStartsInMs + Math.ceil(missingScaledTokens / this.policy.maxNumberToAllow);
    }

    /** The tokens the bucket holds at `nowEpochMs`, read without spending: refilled since its last spend, up to its capacity. */
    computeTokensAt(nowEpochMs: number): number {
        return this.computeScaledTokensAt(nowEpochMs) / this.policy.timebasedFilterMs;
    }

    isAllowed(): boolean {
        return this.isAllowedAt(Date.now());
    }

    /** Whether `allowAt` would allow at `nowEpochMs`, without spending. */
    isAllowedAt(nowEpochMs: number): boolean {
        return this.computeScaledTokensAt(nowEpochMs) >= this.policy.timebasedFilterMs;
    }

    /** A clock that stepped back behind the last refill reads as that refill, so it neither refills nor throws. */
    private computeScaledTokensAt(nowEpochMs: number): number {
        const elapsedMs = Math.max(nowEpochMs, this.refilledAtMs) - this.refilledAtMs;
        return Math.min(this.toScaledCapacity(), this.scaledTokens + elapsedMs * this.policy.maxNumberToAllow);
    }

    private toScaledCapacity(): number {
        return this.policy.maxNumberToAllow * this.policy.timebasedFilterMs;
    }
}

export function toRateLimiter(
    windowDurationMs: number = 1_000,
    maxNumber: number = 20
): RateLimiter {
    return RateLimiter.init(
        windowDurationMs,
        maxNumber
    );
}
