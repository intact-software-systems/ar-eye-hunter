import type { ALStoreDurability } from '../../../al-contracts/al-policy.ts';
import type { ALWorkBatchEndKind, ALWorkDiagnostics } from '../../work/al-work-loop.ts';
import type { ALOutboundCommitConflictCount } from '../admission/commit-fences/al-outbound-commit-conflicts.ts';
import type { ALOutboundRuntimeDiagnosticsEvent } from '../al-outbound-message-runtime.ts';
import type { ALOutboundClaimRun } from './settle-al-outbound-claim.ts';

/** What one batch of an outbound lane did, stated once at its end. */
export interface ALOutboundEffectDrainDiagnostic {
    readonly kind: 'effect-drain';
    readonly lane: ALStoreDurability;
    readonly workerId: string;
    readonly durationMs: number;
    readonly claimedCount: number;
    readonly completedCount: number;
    readonly rescheduledCount: number;
    readonly rejectedCount: number;
    /** The port's reservation of the batch's rows. */
    readonly claimDurationMs: number;
    /** Every claim's own work, summed. */
    readonly runDurationMs: number;
    /** The release flush that ended the batch, and each release a renewal wrote where a finished claim of it would have lapsed (D1138). */
    readonly releaseDurationMs: number;
    /** The claims the lane's renewals found lost since its previous `effect-drain`; each released nothing. */
    readonly lostClaimCount: number;
    /** The finished claims whose release at a renewal (D1138) the store answered since the lane's previous `effect-drain`. */
    readonly lapseReleasedCount: number;
    /** When the batch's run loop started, after its selection and reservation. */
    readonly startedAtMs: number;
    /** Each claim whose work decoded, in the order it settled: a slow drain names the claim that made it slow. */
    readonly claims: readonly ALOutboundClaimRun[];
    /** The rows `expedite()` named that joined the batch after its selection; `claimedCount` counts them too. */
    readonly expeditedCount: number;
    /** How the batch ended: only a `drained` batch reports its storage recovery and its dequeue timing. */
    readonly end: ALWorkBatchEndKind;
    /**
     * Every write of the lane's store that lost since the store was built, by write and fence: the conflicts its
     * commits return as `conflict` and its control admissions retry in the call, which no other event counts. Two
     * drains' counts differ by the losses between them.
     */
    readonly commitConflicts: readonly ALOutboundCommitConflictCount[];
}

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
