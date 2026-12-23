import type { ALWorkClaimLeases } from './al-work-claim-leases.ts';
import type {
    ALWorkBatchEndKind,
    ALWorkDiagnostics,
    ALWorkReadySelection
} from './al-work-loop.ts';

export namespace ALWorkBatchReport {
    export interface Dependencies {
        readonly clock: { nowMs(): number; };
        readonly workerId: string;
        readonly diagnostics: ((event: ALWorkDiagnostics) => void) | undefined;
        /** The lost and lapse-released claims a batch's end states, taken only when it states one, so none goes unstated. */
        readonly claimLeases: Pick<ALWorkClaimLeases, 'takeLostCount' | 'takeLapseReleasedCount'>;
    }

    /** What a running batch has accumulated: its outcome counts and the two phases the loop itself times. */
    export interface Progress {
        claimedCount: number;
        completedCount: number;
        rescheduledCount: number;
        rejectedCount: number;
        /** The rows `expedite()` named that the batch claimed after its selection. */
        expeditedCount: number;
        runDurationMs: number;
        releaseDurationMs: number;
    }

    /** A batch once its selection is reserved, with the progress its end reads when the batch ends. */
    export interface Start {
        /** Source-process start before exhaustion, selection and claim. */
        readonly batchStartedAtMs: number;
        readonly selection: ALWorkReadySelection;
        /** The instant the run loop started, after the selection and the reservation. */
        readonly runStartedAtMs: number;
        readonly progress: Progress;
    }
}

/**
 * One batch's diagnostics: its start, stated once its selection is reserved and before its first claim runs, and
 * exactly one end for a batch that started. A batch that disposal stopped before its selection, or whose selection
 * threw, states neither.
 */
export class ALWorkBatchReport {
    private readonly dependencies: ALWorkBatchReport.Dependencies;
    private started: ALWorkBatchReport.Start | undefined;

    constructor(dependencies: ALWorkBatchReport.Dependencies) {
        this.dependencies = dependencies;
    }

    start(started: ALWorkBatchReport.Start): void {
        this.started = started;
        const { diagnostics, workerId } = this.dependencies;
        try {
            diagnostics?.({
                kind: 'work-batch-started',
                workerId,
                startedAtMs: started.runStartedAtMs,
                claimedCount: started.progress.claimedCount
            });
        }
        catch (error) {
            // Thrown here, it would strand the claims the batch reserved but has not run until their leases expire.
            console.error('ALM work batch start diagnostics failed', error);
        }
    }

    /** States the batch's end once; nothing for a batch that never started or already ended. */
    end(end: ALWorkBatchEndKind): void {
        const started = this.started;
        if (started === undefined) {
            return;
        }
        this.started = undefined;
        const { batchStartedAtMs, selection, runStartedAtMs, progress } = started;
        const { clock, workerId, diagnostics, claimLeases } = this.dependencies;
        if (diagnostics === undefined) {
            return;
        }
        diagnostics({
            kind: 'work-batch',
            batchStartedAtMs,
            workerId,
            durationMs: computeALWorkElapsedMs(batchStartedAtMs, clock.nowMs()),
            ...progress,
            lostClaimCount: claimLeases.takeLostCount(),
            lapseReleasedCount: claimLeases.takeLapseReleasedCount(),
            selectionDurationMs: selection.selectionDurationMs,
            claimDurationMs: selection.claimDurationMs,
            queueWaitMs: computeALWorkQueueWaitMs(selection.earliestDueAtMs, batchStartedAtMs),
            startedAtMs: runStartedAtMs,
            end
        });
    }
}

/** A clock that steps backwards under a system time change must never report a negative phase. */
export function computeALWorkElapsedMs(startedAtMs: number, endedAtMs: number): number {
    return Math.max(0, endedAtMs - startedAtMs);
}

/** A stretch of time on the loop's clock. */
export interface ALWorkSpan {
    readonly startedAtMs: number;
    readonly endedAtMs: number;
}

/** The time at least one of the spans covers: what two of them share counts once. */
export function computeALWorkSpansMs(spans: readonly ALWorkSpan[]): number {
    let coveredMs = 0;
    let coveredUntilMs = -Infinity;
    for (const span of spans.toSorted((left, right) => left.startedAtMs - right.startedAtMs)) {
        coveredMs += computeALWorkElapsedMs(Math.max(span.startedAtMs, coveredUntilMs), span.endedAtMs);
        coveredUntilMs = Math.max(coveredUntilMs, span.endedAtMs);
    }
    return coveredMs;
}

/** A batch that claimed nothing waited on nothing, so it reports no wait rather than a made-up one. */
function computeALWorkQueueWaitMs(
    earliestDueAtMs: number | undefined,
    batchStartedAtMs: number
): number {
    return earliestDueAtMs === undefined ? 0 : computeALWorkElapsedMs(earliestDueAtMs, batchStartedAtMs);
}
