export namespace SlidingWindowLog {
    export interface Config {
        readonly windowMs: number;
        /** How many arrivals within the window reach the threshold. */
        readonly threshold: number;
    }
}

/**
 * Counts arrivals exactly, by keeping the instants of the newest `threshold` of them. `RateLimiter` refills while
 * arrivals go on and `SlidingWindowCounter` counts by bucket, so neither tells the nth arrival within a window.
 */
export class SlidingWindowLog {
    private readonly config: SlidingWindowLog.Config;
    private arrivedAtMs: readonly number[] = [];

    constructor(config: SlidingWindowLog.Config) {
        this.config = config;
    }

    /**
     * Whether this arrival and those less than a window before it reach the threshold. A clock that stepped back has
     * left later arrivals ahead of it, whose age is unknown: they no longer count.
     */
    recordAt(nowMs: number): boolean {
        const recent = this.arrivedAtMs.filter((arrivedAtMs) =>
            arrivedAtMs <= nowMs && nowMs - arrivedAtMs < this.config.windowMs
        );
        this.arrivedAtMs = [...recent, nowMs].slice(-this.config.threshold);
        return this.arrivedAtMs.length === this.config.threshold;
    }
}
