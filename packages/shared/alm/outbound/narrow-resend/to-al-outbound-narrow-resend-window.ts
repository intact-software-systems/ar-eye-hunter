import type {
    ALOutboundAttemptBudget,
    ALOutboundAttemptDeadline
} from '../attempt-deadline/compute-al-outbound-attempt-deadline.ts';
import type { NarrowResendWaitPolicy } from './narrow-resend-setting.ts';

export interface ToALOutboundNarrowResendWindowInput {
    readonly deadline: ALOutboundAttemptDeadline;
    readonly pending: ALOutboundAttemptBudget;
    readonly wait: NarrowResendWaitPolicy;
    readonly nowMs: number;
}

/**
 * Each resend waits twice as long as the copy before it, and the last one until the receipt ends, `endsAfterMs` after
 * the first copy left. That time is the sum of the windows so far, since the first of them starts when that copy leaves.
 */
export function toALOutboundNarrowResendWindow(input: ToALOutboundNarrowResendWindowInput): ALOutboundAttemptDeadline {
    const { deadline, pending, wait, nowMs } = input;
    if (deadline.kind !== 'retry') {
        return deadline;
    }
    const toWindowMs = (attempts: number) => Math.min(wait.maxMs, pending.timeoutMs * 2 ** attempts);
    const { attempts } = deadline.next;
    const elapsedMs = Array.from({ length: attempts }, (_, attempt) => toWindowMs(attempt))
        .reduce((sumMs, windowMs) => sumMs + windowMs, 0);
    const leftMs = wait.endsAfterMs - elapsedMs;
    if (leftMs <= 0) {
        return { kind: 'exhausted' };
    }
    const windowMs = attempts === pending.maxAttempts ? leftMs : Math.min(toWindowMs(attempts), leftMs);
    return { ...deadline, next: { attempts, deadlineAtMs: nowMs + windowMs } };
}
