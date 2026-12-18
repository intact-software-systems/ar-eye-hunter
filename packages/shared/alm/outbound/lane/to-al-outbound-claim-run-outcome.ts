import { RetryableConflictError } from '../../../resilience/try-with-policy.ts';
import { toALStorageUnavailable } from '../../storage/al-storage-unavailable.ts';
import { toALWorkFailureOutcome, type ALWorkAttemptResult } from '../../work/al-work-loop.ts';

/**
 * Why a claim run settled `retry` or `not-ready` rather than completing: a commit of it lost a fence (`conflict`), its
 * store failed (`storage-unavailable`), its planner still waits for authority (`awaiting-authority`), its work answered
 * `not-ready` (a send its carrier could not take, which the attempt's `attempt-settled` names, or a held row) or `retry`
 * (a send its carrier failed, a parked control that parked again), or it threw anything else (`error`). Every other
 * outcome states `none`.
 */
export type ALOutboundClaimRetryReason =
    | 'none'
    | 'conflict'
    | 'storage-unavailable'
    | 'awaiting-authority'
    | 'not-ready'
    | 'retry'
    | 'error';

/** What one claim run answered its work loop, and why it did not complete. */
export interface ALOutboundClaimRunOutcome {
    /** The run's answer; a run that threw states the outcome the work loop makes of the throw. */
    readonly outcome: ALWorkAttemptResult['status'];
    readonly retryReason: ALOutboundClaimRetryReason;
    /** The thrown error's message, which names the commit a conflict lost, or `none` for a run that threw nothing. */
    readonly thrownMessage: string;
    /**
     * When a `not-ready` answer asks to run again: a carrier's retry (capped at the message's expiry), an open breaker's
     * backoff, a deferred retained admission's or a planner's authority delay, a message end's held admission; `null`
     * for every other outcome. A dequeue hold answers `retained`, so the lease or release that ends it is not here.
     */
    readonly readyAtMs: number | null;
}

/** A run that answered; a planner's not-ready, which the settlement turned into an answer, keeps its thrown message. */
export function toALOutboundAnsweredClaimRunOutcome(
    result: ALWorkAttemptResult,
    awaitingAuthority: Error | undefined
): ALOutboundClaimRunOutcome {
    const readyAtMs = result.status === 'not-ready' ? result.readyAtMs : null;
    if (awaitingAuthority !== undefined) {
        return {
            outcome: result.status,
            retryReason: 'awaiting-authority',
            thrownMessage: awaitingAuthority.message,
            readyAtMs
        };
    }
    const retryReason = result.status === 'retry' || result.status === 'not-ready' ? result.status : 'none';
    return { outcome: result.status, retryReason, thrownMessage: 'none', readyAtMs };
}

/** A run that threw, as the work loop releases it (`toALWorkFailureOutcome`). */
export function toALOutboundThrownClaimRunOutcome(error: Error): ALOutboundClaimRunOutcome {
    const { status } = toALWorkFailureOutcome(error);
    return {
        outcome: status,
        retryReason: status === 'retry' ? toThrownRetryReason(error) : 'none',
        thrownMessage: error.message,
        readyAtMs: null
    };
}

function toThrownRetryReason(error: Error): ALOutboundClaimRetryReason {
    if (error instanceof RetryableConflictError) {
        return 'conflict';
    }
    return toALStorageUnavailable(error) === undefined ? 'error' : 'storage-unavailable';
}
