import type { ALOutboundPendingAckSnapshot } from '../../al-runtime-state-snapshots.ts';
import type { ALOutboundAttemptDeadline } from '../attempt-deadline/compute-al-outbound-attempt-deadline.ts';
import type { NarrowResendWaitPolicy } from './narrow-resend-setting.ts';

export interface ToALOutboundNarrowResendWindowInput {
    readonly deadline: ALOutboundAttemptDeadline;
    readonly pending: ALOutboundPendingAckSnapshot;
    readonly wait: NarrowResendWaitPolicy;
    readonly sentAtMs: number;
    readonly nowMs: number;
}

/** Each resend waits twice as long as the copy before it, and none goes out once `endsAfterMs` has passed. */
export function toALOutboundNarrowResendWindow(input: ToALOutboundNarrowResendWindowInput): ALOutboundAttemptDeadline {
    const { deadline, pending, wait, nowMs } = input;
    const endsAtMs = input.sentAtMs + wait.endsAfterMs;
    if (deadline.kind !== 'retry') {
        return deadline;
    }
    if (nowMs >= endsAtMs) {
        return { kind: 'exhausted' };
    }
    const windowMs = Math.min(wait.maxMs, pending.timeoutMs * 2 ** deadline.next.attempts);
    return { ...deadline, next: { ...deadline.next, deadlineAtMs: Math.min(nowMs + windowMs, endsAtMs) } };
}
