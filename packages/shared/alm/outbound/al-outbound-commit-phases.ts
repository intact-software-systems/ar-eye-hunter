import type { ALStoreDurability } from '../../al-contracts/al-policy.ts';
import type { ALMessageTrace } from '../../al-contracts/trace/to-al-message-trace.ts';
import type { IndexedDbTransactionTimings } from '../../persistence/indexed-db-transaction-timings.ts';
import type {
    ALOutboundCommitBundleOutcome,
    ALOutboundCommitOrigin,
    ALOutboundRuntimeDiagnosticsEvent
} from './al-outbound-message-runtime.ts';

export namespace ALOutboundPhaseTimings {
    export interface Input {
        readonly nowMs: () => number;
        /** The store's round trips so far, which a read phase counts; undefined for a step that counts none. */
        readonly getReadOperationCount: (() => number) | undefined;
        /** The page's recorder, for a step that states its transaction window; undefined for one that does not. */
        readonly transactionTimings: IndexedDbTransactionTimings | undefined;
        /** Where the step's transaction window starts on `nowMs`'s clock: its own start, or that of the run it ends. */
        readonly windowStartedAtMs: number;
    }

    /** The window a step states last on its event; empty for a step whose page records no transactions. */
    export interface TransactionWindowField {
        readonly transactionWindow?: IndexedDbTransactionTimings.Window;
    }
}

/**
 * Times the phases one outbound step awaits, each summed over its runs, and the transactions on the page's database
 * from the step's start: the accumulator `commit-phases`, a repair hint's phases and `control-admission` share. It
 * times and counts only: every run's result and failure passes through it unchanged.
 */
export class ALOutboundPhaseTimings<TPhase extends string> {
    readonly windowStartedAtMs: number;
    private readonly input: ALOutboundPhaseTimings.Input;
    private readonly durationsMs = new Map<TPhase, number>();
    private readOperationCount = 0;

    constructor(input: ALOutboundPhaseTimings.Input) {
        this.input = input;
        this.windowStartedAtMs = input.windowStartedAtMs;
    }

    async time<T>(phase: TPhase, run: () => Promise<T>): Promise<T> {
        const startedAtMs = this.input.nowMs();
        try {
            return await run();
        }
        finally {
            const elapsedMs = Math.max(0, this.input.nowMs() - startedAtMs);
            this.durationsMs.set(phase, this.getDurationMs(phase) + elapsedMs);
        }
    }

    /** Times a read phase, and counts the store's round trips observed while it ran. */
    async timeRead<T>(phase: TPhase, read: () => Promise<T>): Promise<T> {
        const { getReadOperationCount } = this.input;
        const operationsBefore = getReadOperationCount?.() ?? 0;
        try {
            return await this.time(phase, read);
        }
        finally {
            this.readOperationCount += (getReadOperationCount?.() ?? 0) - operationsBefore;
        }
    }

    getDurationMs(phase: TPhase): number {
        return this.durationsMs.get(phase) ?? 0;
    }

    getReadOperationCount(): number {
        return this.readOperationCount;
    }

    /** The transactions on the page's database from the window's start to now, on the step's own clock. */
    summarizeTransactions(): ALOutboundPhaseTimings.TransactionWindowField {
        const { transactionTimings } = this.input;
        if (transactionTimings === undefined) {
            return {};
        }
        const nowMs = this.input.nowMs();
        return {
            transactionWindow: transactionTimings.summarize({
                startMs: this.windowStartedAtMs,
                endMs: nowMs,
                clockNowMs: nowMs
            })
        };
    }
}

export namespace ALOutboundCommitPhases {
    export interface Input {
        readonly lane: ALStoreDurability;
        readonly senderId: string;
        readonly msgId: string;
        readonly typeId: string;
        readonly origin: ALOutboundCommitOrigin;
        readonly trace: ALMessageTrace;
        /** The repair hint's run that made this commit, whose window it ends; undefined for a commit no hint's run made. */
        readonly repairHint: ALOutboundRepairHintPhases | undefined;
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
    private readonly timings: ALOutboundPhaseTimings<'read' | 'commit'>;
    private commitOutcome: ALOutboundCommitBundleOutcome = 'not-attempted';
    private commitAttemptCount = 0;

    constructor(input: ALOutboundCommitPhases.Input) {
        this.input = input;
        this.timings = new ALOutboundPhaseTimings({
            nowMs: input.nowMs,
            getReadOperationCount: input.getReadOperationCount,
            transactionTimings: input.transactionTimings,
            // A hint's dispatch states the transactions of the hint's whole run, its reads and plan included.
            windowStartedAtMs: input.repairHint?.windowStartedAtMs ?? input.nowMs()
        });
    }

    async withReadPhase<T>(read: () => Promise<T>): Promise<T> {
        return await this.timings.timeRead('read', read);
    }

    async withCommitPhase<TOutcome extends ALOutboundCommitBundleOutcome>(
        commit: () => Promise<TOutcome>
    ): Promise<TOutcome> {
        this.commitAttemptCount += 1;
        const outcome = await this.timings.time('commit', commit);
        this.commitOutcome = outcome;
        return outcome;
    }

    toEvent(): ALOutboundRuntimeDiagnosticsEvent {
        return {
            kind: 'commit-phases',
            lane: this.input.lane,
            senderId: this.input.senderId,
            msgId: this.input.msgId,
            typeId: this.input.typeId,
            origin: this.input.origin,
            readDurationMs: this.timings.getDurationMs('read'),
            readOperationCount: this.timings.getReadOperationCount(),
            commitDurationMs: this.timings.getDurationMs('commit'),
            commitOutcome: this.commitOutcome,
            commitAttemptCount: this.commitAttemptCount,
            ...this.input.trace,
            // After the trace, so every match above still finds the event: the hint whose run committed it.
            ...this.input.repairHint?.toFields(),
            // Last, so every match above still finds the event: the transactions the commit ran among.
            ...this.timings.summarizeTransactions()
        };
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
 * be split into those and the dispatch's own read and commit; the dispatch's transaction window starts where these
 * phases were created. It times only: no result passes through it changed.
 */
export class ALOutboundRepairHintPhases {
    /** Where the hint's run began, on the owner's clock: the start of its dispatch's transaction window. */
    readonly windowStartedAtMs: number;
    private readonly input: ALOutboundRepairHintPhases.Input;
    private readonly timings: ALOutboundPhaseTimings<'read' | 'plan'>;

    constructor(input: ALOutboundRepairHintPhases.Input) {
        this.input = input;
        this.windowStartedAtMs = input.nowMs();
        this.timings = new ALOutboundPhaseTimings({
            nowMs: input.nowMs,
            getReadOperationCount: undefined,
            transactionTimings: undefined,
            windowStartedAtMs: this.windowStartedAtMs
        });
    }

    async withRead<T>(read: () => Promise<T>): Promise<T> {
        return await this.timings.time('read', read);
    }

    async withPlan<T>(plan: () => Promise<T>): Promise<T> {
        return await this.timings.time('plan', plan);
    }

    toFields(): ALOutboundRepairHintPhases.Fields {
        return {
            repairHintEffectId: this.input.effectId,
            repairHintReadDurationMs: this.timings.getDurationMs('read'),
            repairHintPlanDurationMs: this.timings.getDurationMs('plan')
        };
    }
}
