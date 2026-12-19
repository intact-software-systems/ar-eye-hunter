import type { ALStoreDurability } from '../../../al-contracts/al-policy.ts';
import type { IndexedDbTransactionTimings } from '../../../persistence/indexed-db-transaction-timings.ts';
import type { ALWorkBatchDiagnostics, ALWorkDiagnostics } from '../../work/al-work-loop.ts';
import type { ALOutboundCommitConflictCount } from '../admission/commit-fences/al-outbound-commit-conflicts.ts';
import type { ALOutboundRuntimeDiagnosticsEvent } from '../al-outbound-message-runtime.ts';
import type { ALOutboundClaimRun } from './settle-al-outbound-claim.ts';

/** What the outbound lane adds to its work loop's statement. */
export interface ALOutboundWorkDiagnosticContext {
    readonly lane: ALStoreDurability;
    /** The claims the lane's running batch settled. */
    readonly claimRuns: readonly ALOutboundClaimRun[];
    /** The lane store's lost writes since it was built (`getCommitConflictCounts`). */
    readonly commitConflicts: readonly ALOutboundCommitConflictCount[];
    /** The lane pair's recorder of its database's transactions; undefined unless the page records them. */
    readonly transactionTimings: IndexedDbTransactionTimings | undefined;
    /** The work loop's clock, which a batch's times are on: read only to place its windows on the recorder's. */
    readonly readWorkNowMs: () => number;
}

/**
 * A work loop's statement as the outbound lane states it, with the claims the lane's running batch settled and its
 * store's lost writes. A drain's `expeditedCount`, `end`, `commitConflicts`, the batch's own start, selection and queue
 * wait, and last its transaction windows follow `claims`, so a `contains` match on the fields before them still finds
 * it.
 */
export function toALOutboundWorkDiagnostic(
    event: ALWorkDiagnostics,
    context: ALOutboundWorkDiagnosticContext
): ALOutboundRuntimeDiagnosticsEvent {
    const { lane } = context;
    switch (event.kind) {
        case 'readiness-probe':
            return {
                kind: 'readiness-probe',
                lane,
                workerId: event.workerId,
                cause: event.cause,
                readyAtMs: event.readyAtMs,
                durationMs: event.durationMs
            };
        case 'work-batch-started':
            return {
                kind: 'effect-drain-started',
                lane,
                workerId: event.workerId,
                startedAtMs: event.startedAtMs,
                claimedCount: event.claimedCount
            };
        case 'work-batch':
            return {
                kind: 'effect-drain',
                lane,
                workerId: event.workerId,
                durationMs: event.durationMs,
                claimedCount: event.claimedCount,
                completedCount: event.completedCount,
                rescheduledCount: event.rescheduledCount,
                rejectedCount: event.rejectedCount,
                claimDurationMs: event.claimDurationMs,
                runDurationMs: event.runDurationMs,
                releaseDurationMs: event.releaseDurationMs,
                lostClaimCount: event.lostClaimCount,
                startedAtMs: event.startedAtMs,
                claims: context.claimRuns,
                expeditedCount: event.expeditedCount,
                end: event.end,
                commitConflicts: context.commitConflicts,
                batchStartedAtMs: event.batchStartedAtMs,
                selectionDurationMs: event.selectionDurationMs,
                queueWaitMs: event.queueWaitMs,
                ...summarizeALOutboundDrainTransactions(event, context)
            };
    }
}

interface ALOutboundDrainTransactionWindows {
    readonly claimTransactionWindow?: IndexedDbTransactionTimings.Window;
    readonly releaseTransactionWindow?: IndexedDbTransactionTimings.Window;
}

/**
 * The transactions of a batch's claim, from its start to its run loop's (the exhaustion sweep, the selection and the
 * reservation), and of its release flush, the last `releaseDurationMs` before its end: the flush is the batch's last
 * step, and the loop states the batch as it returns.
 */
function summarizeALOutboundDrainTransactions(
    event: ALWorkBatchDiagnostics,
    context: ALOutboundWorkDiagnosticContext
): ALOutboundDrainTransactionWindows {
    const { transactionTimings } = context;
    if (transactionTimings === undefined) {
        return {};
    }
    const clockNowMs = context.readWorkNowMs();
    const endedAtMs = event.batchStartedAtMs + event.durationMs;
    return {
        claimTransactionWindow: transactionTimings.summarize({
            startMs: event.batchStartedAtMs,
            endMs: event.startedAtMs,
            clockNowMs
        }),
        releaseTransactionWindow: transactionTimings.summarize({
            startMs: endedAtMs - event.releaseDurationMs,
            endMs: endedAtMs,
            clockNowMs
        })
    };
}
