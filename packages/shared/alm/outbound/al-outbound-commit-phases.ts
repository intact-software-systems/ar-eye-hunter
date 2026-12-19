import type { ALStoreDurability } from '../../al-contracts/al-policy.ts';
import type { ALMessageTrace } from '../../al-contracts/trace/to-al-message-trace.ts';
import type { IndexedDbTransactionTimings } from '../../persistence/indexed-db-transaction-timings.ts';
import type {
    ALOutboundCommitBundleOutcome,
    ALOutboundCommitOrigin,
    ALOutboundRuntimeDiagnosticsEvent
} from './al-outbound-message-runtime.ts';

export namespace ALOutboundCommitPhases {
    export interface Input {
        readonly lane: ALStoreDurability;
        readonly senderId: string;
        readonly msgId: string;
        readonly typeId: string;
        readonly origin: ALOutboundCommitOrigin;
        readonly trace: ALMessageTrace;
        /** What the repair hint's run spent before this commit; undefined for a commit no hint's run made. */
        readonly repairHint: ALOutboundRepairHintPhases.Fields | undefined;
        readonly nowMs: () => number;
        readonly getReadOperationCount: () => number;
        /** The page's recorder, for a commit that states its transaction window; undefined for one that does not. */
        readonly transactionTimings: IndexedDbTransactionTimings | undefined;
    }
}

/**
 * Splits one admission commit into the read chain it walked and the write transaction it opened,
 * so a slow commit says which of the two it spent. A commit that settles before the write reports
 * `not-attempted` with a zero commit duration, which is itself the answer to "did it commit?".
 */
export class ALOutboundCommitPhases {
    private readonly input: ALOutboundCommitPhases.Input;
    /** Where the commit's transaction window starts: where its phases were created, before its first read. */
    private readonly windowStartedAtMs: number;
    private readDurationMs = 0;
    private readOperationCount = 0;
    private commitDurationMs = 0;
    private commitOutcome: ALOutboundCommitBundleOutcome = 'not-attempted';
    private commitAttemptCount = 0;

    constructor(input: ALOutboundCommitPhases.Input) {
        this.input = input;
        this.windowStartedAtMs = input.nowMs();
    }

    async withReadPhase<T>(read: () => Promise<T>): Promise<T> {
        const startedAtMs = this.input.nowMs();
        const operationsBefore = this.input.getReadOperationCount();
        try {
            return await read();
        }
        finally {
            this.readDurationMs += this.elapsedSince(startedAtMs);
            this.readOperationCount += this.input.getReadOperationCount() - operationsBefore;
        }
    }

    async withCommitPhase<TOutcome extends ALOutboundCommitBundleOutcome>(
        commit: () => Promise<TOutcome>
    ): Promise<TOutcome> {
        const startedAtMs = this.input.nowMs();
        this.commitAttemptCount += 1;
        try {
            const outcome = await commit();
            this.commitOutcome = outcome;
            return outcome;
        }
        finally {
            this.commitDurationMs += this.elapsedSince(startedAtMs);
        }
    }

    toEvent(): ALOutboundRuntimeDiagnosticsEvent {
        const { transactionTimings } = this.input;
        return {
            kind: 'commit-phases',
            lane: this.input.lane,
            senderId: this.input.senderId,
            msgId: this.input.msgId,
            typeId: this.input.typeId,
            origin: this.input.origin,
            readDurationMs: this.readDurationMs,
            readOperationCount: this.readOperationCount,
            commitDurationMs: this.commitDurationMs,
            commitOutcome: this.commitOutcome,
            commitAttemptCount: this.commitAttemptCount,
            ...this.input.trace,
            // After the trace, so every match above still finds the event: the hint whose run committed it.
            ...this.input.repairHint,
            // Last, so every match above still finds the event: the transactions the commit ran among.
            ...(transactionTimings === undefined
                ? {}
                : { transactionWindow: this.summarizeTransactions(transactionTimings) })
        };
    }

    private summarizeTransactions(transactionTimings: IndexedDbTransactionTimings): IndexedDbTransactionTimings.Window {
        const nowMs = this.input.nowMs();
        return transactionTimings.summarize({ startMs: this.windowStartedAtMs, endMs: nowMs, clockNowMs: nowMs });
    }

    private elapsedSince(startedAtMs: number): number {
        return Math.max(0, this.input.nowMs() - startedAtMs);
    }
}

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
