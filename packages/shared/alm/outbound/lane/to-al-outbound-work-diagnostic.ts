import type { ALStoreDurability } from '../../../al-contracts/al-policy.ts';
import type { ALWorkDiagnostics } from '../../work/al-work-loop.ts';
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
}

/**
 * A work loop's statement as the outbound lane states it, with the claims the lane's running batch settled and its
 * store's lost writes. The outbound owner reserves without reading a page, so a drain carries no selection read and no
 * queue wait. A drain's `expeditedCount`, `end` and `commitConflicts` follow `claims`, so a `contains` match on the
 * fields before them still finds it.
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
                lapseReleasedCount: event.lapseReleasedCount,
                startedAtMs: event.startedAtMs,
                claims: context.claimRuns,
                expeditedCount: event.expeditedCount,
                end: event.end,
                commitConflicts: context.commitConflicts
            };
    }
}
