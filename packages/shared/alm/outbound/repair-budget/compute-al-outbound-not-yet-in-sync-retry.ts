import type { ALOutboundNotYetInSyncRetrySnapshot } from '../../al-runtime-state-snapshots.ts';
import type { ALOutboundDurableEffect } from '../admission/al-outbound-admission-store.ts';
import type { ALOutboundSettlementFact } from '../al-outbound-message-runtime.ts';
import { toALOutboundEffectId } from '../to-al-outbound-effect-id.ts';

/**
 * The not-yet-in-sync retry a NACK owes its message, from the message's plan as its repair admission read it before the
 * NACK's admission; undefined for a NACK that owes none.
 */
export interface ALOutboundNotYetInSyncRetryPolicy {
    readonly maxAttempts: number;
    readonly retryDelayMs: number;
    /** The message deadline, which ends the retry; undefined for a message that names none. */
    readonly expireAtTimestamp: number | undefined;
}

/** What the NACK's admission read of the retry, beside the rows its commit is fenced on. */
export interface ALOutboundNotYetInSyncRetryRead {
    readonly policy: ALOutboundNotYetInSyncRetryPolicy;
    readonly recorded: ALOutboundNotYetInSyncRetrySnapshot | undefined;
    /** Whether the recorded retry's work row still waits to run. */
    readonly pending: boolean;
}

export interface ALOutboundNotYetInSyncRetryEffectWrite {
    readonly effectId: string;
    readonly payload: Extract<ALOutboundDurableEffect<never>, { kind: 'nack-retry'; }>;
    readonly retryAtMs: number;
    readonly expireAtTimestamp: number | undefined;
}

/** The retry the NACK's own commit writes: its work row and the record that counts it, or why it writes none. */
export type ALOutboundNotYetInSyncRetryDecision =
    | Readonly<{ kind: 'none'; }>
    | Readonly<{ kind: 'pending'; }>
    | Readonly<{ kind: 'exhausted'; maxAttempts: number; }>
    | Readonly<{
        kind: 'schedule';
        effect: ALOutboundNotYetInSyncRetryEffectWrite;
        record: ALOutboundNotYetInSyncRetrySnapshot;
        recordExpireAtTimestamp: number;
    }>;

export interface ComputeALOutboundNotYetInSyncRetryInput {
    readonly retry: ALOutboundNotYetInSyncRetryRead | undefined;
    readonly msgId: string;
    /** Whether the message ended: an ended message is retried no more and states no exhaustion. */
    readonly ended: boolean;
    readonly nowMs: number;
    /** The bound of a retry record whose message names no deadline. */
    readonly repairAttemptTtlMs: number;
}

/**
 * A retry already waiting answers for this NACK too; a spent budget, or a message past its deadline, is exhausted;
 * otherwise the next attempt is scheduled.
 */
export function computeALOutboundNotYetInSyncRetry(
    input: ComputeALOutboundNotYetInSyncRetryInput
): ALOutboundNotYetInSyncRetryDecision {
    const { retry, msgId, nowMs } = input;
    if (retry === undefined || input.ended) {
        return { kind: 'none' };
    }
    if (retry.pending) {
        return { kind: 'pending' };
    }
    const { policy } = retry;
    const attempts = (retry.recorded?.attempts ?? 0) + 1;
    const recordExpireAtTimestamp = policy.expireAtTimestamp ?? nowMs + input.repairAttemptTtlMs;
    if (attempts > policy.maxAttempts || recordExpireAtTimestamp <= nowMs) {
        return { kind: 'exhausted', maxAttempts: policy.maxAttempts };
    }
    const effectId = toALOutboundEffectId(['nack-retry', msgId, 'not-yet-in-sync', attempts]);
    return {
        kind: 'schedule',
        effect: {
            effectId,
            payload: { kind: 'nack-retry', msgId, reason: 'not-yet-in-sync' },
            retryAtMs: nowMs + policy.retryDelayMs,
            expireAtTimestamp: policy.expireAtTimestamp
        },
        record: { msgId, attempts, pendingEffectId: effectId },
        recordExpireAtTimestamp
    };
}

/** The fact a NACK whose retry budget ran out states once its commit lands; none for any other decision. */
export function toALOutboundNotYetInSyncExhaustedFacts(
    decision: ALOutboundNotYetInSyncRetryDecision,
    msgId: string,
    traceId: string
): readonly ALOutboundSettlementFact[] {
    return decision.kind === 'exhausted'
        ? [{
            kind: 'not-yet-in-sync-exhausted',
            msgId,
            traceId,
            detail: `The not-yet-in-sync retry budget of ${decision.maxAttempts} ran out.`
        }]
        : [];
}
