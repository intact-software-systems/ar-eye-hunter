import type { RallarBlackBoxRecipeStats, RallarBlackBoxTestStatsSnapshot } from '../runtime/runtime-stats-contracts.ts';

export namespace PeriodicPageStats {
    export interface Input {
        /** The stats with the page's readings; it can take longer than the interval. */
        readStats(): Promise<RallarBlackBoxRecipeStats>;
        /** The runtime's own stats, which read no page. */
        toOwnStats(): RallarBlackBoxTestStatsSnapshot;
        sendStats(stats: RallarBlackBoxTestStatsSnapshot): void;
        recordFailure(error: string): void;
    }
}

/** The control client's stats of one interval, whose page reading can overlap the next or settle too late. */
export class PeriodicPageStats {
    private readonly input: PeriodicPageStats.Input;
    private reading: Promise<RallarBlackBoxRecipeStats> | undefined;
    private lastFailures: readonly string[] = [];

    constructor(input: PeriodicPageStats.Input) {
        this.input = input;
    }

    /** One page reading runs at a time: a tick that finds the last one unsettled sends the runtime's own stats. */
    async send(): Promise<void> {
        if (this.reading !== undefined) {
            this.input.sendStats(this.input.toOwnStats());
            return;
        }
        const reading = this.input.readStats();
        this.reading = reading;
        const { stats, readingFailures } = await reading;
        if (this.reading !== reading) {
            return;
        }
        this.reading = undefined;
        this.recordNewFailures(readingFailures);
        this.input.sendStats(stats);
    }

    /**
     * The stats stopped or the assignment changed: a reading that settles later is neither sent nor reported, and the
     * next assignment reports its own failures.
     */
    dropReading(): void {
        this.reading = undefined;
        this.lastFailures = [];
    }

    /** A failure is reported once, until a reading goes without it. */
    private recordNewFailures(failures: readonly string[]): void {
        for (const failure of failures.filter((text) => !this.lastFailures.includes(text))) {
            this.input.recordFailure(failure);
        }
        this.lastFailures = failures;
    }
}
