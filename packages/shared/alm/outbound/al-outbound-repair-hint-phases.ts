export namespace ALOutboundRepairHintPhases {
    export interface Input {
        /** The hint's work row, which the claim that runs it names in its `effect-drain` entry. */
        readonly effectId: string;
        readonly nowMs: () => number;
    }

    /** What a hint's run spent before one repair dispatch it commits, stated on that dispatch's `commit-phases`. */
    export interface Fields {
        readonly repairHintEffectId: string;
        /** The store reads the run made for this dispatch: the sequence's sent row by its track, and its repair read. */
        readonly repairHintReadDurationMs: number;
        /** The repair plan the run asked the composition for, for this dispatch. */
        readonly repairHintPlanDurationMs: number;
    }
}

/**
 * Times the reads and the repair plan one hint run makes before a repair dispatch, so the claim that runs the hint can
 * be split into those and the dispatch's own read and commit. It times only: no result passes through it changed.
 */
export class ALOutboundRepairHintPhases {
    private readonly input: ALOutboundRepairHintPhases.Input;
    private readDurationMs = 0;
    private planDurationMs = 0;

    constructor(input: ALOutboundRepairHintPhases.Input) {
        this.input = input;
    }

    async withRead<T>(read: () => Promise<T>): Promise<T> {
        const startedAtMs = this.input.nowMs();
        try {
            return await read();
        }
        finally {
            this.readDurationMs += this.elapsedSince(startedAtMs);
        }
    }

    async withPlan<T>(plan: () => Promise<T>): Promise<T> {
        const startedAtMs = this.input.nowMs();
        try {
            return await plan();
        }
        finally {
            this.planDurationMs += this.elapsedSince(startedAtMs);
        }
    }

    toFields(): ALOutboundRepairHintPhases.Fields {
        return {
            repairHintEffectId: this.input.effectId,
            repairHintReadDurationMs: this.readDurationMs,
            repairHintPlanDurationMs: this.planDurationMs
        };
    }

    private elapsedSince(startedAtMs: number): number {
        return Math.max(0, this.input.nowMs() - startedAtMs);
    }
}
