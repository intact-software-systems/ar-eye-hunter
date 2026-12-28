import {
    AL_SUBMISSION_NOT_READY_RETRY_MS,
    type ALOutboundSettledSendResult
} from '../../../alm/outbound/al-outbound-message-runtime.ts';
import { DEFAULT_RESOURCE_INBOX_RETRY_HORIZON_MS } from '../../../queuebox/ResourceInboxRetryPolicy.ts';

/** No process tries an unsent copy again for this part of its age, as a divisor. */
const UNOPENED_RECIPIENT_WAIT_AGE_DIVISOR = 30;

export interface ComputeWsQueueBoxServerUnopenedRecipientResultInput {
    /** Whether an upgrade admitted here has yet to open the recipient's socket. */
    readonly awaited: boolean;
    /** When the copy was planned, for a connection open at that moment. */
    readonly plannedAtMs: number;
    readonly nowMs: number;
}

/**
 * What the send of a copy answers when its connection is not open here (D1452). An awaited socket is waited for. Any
 * other connection ended, or another process of the same database holds it, which this one cannot tell: every process
 * claims these rows. So the copy is tried again, by whichever process claims it, until it is as old as a failing row's
 * whole retry time, and then ends. The wait is uncharged, since a claim here says nothing about the holder, and grows
 * with the copy's age.
 */
export function computeWsQueueBoxServerUnopenedRecipientResult(
    { awaited, plannedAtMs, nowMs }: ComputeWsQueueBoxServerUnopenedRecipientResultInput
): ALOutboundSettledSendResult {
    const ageMs = nowMs - plannedAtMs;
    if (!awaited && ageMs >= DEFAULT_RESOURCE_INBOX_RETRY_HORIZON_MS) {
        return {
            status: 'no-targets',
            submissionAttempted: false,
            reason: 'No process sent the copy to an open WS connection in time'
        };
    }
    return {
        status: 'not-ready',
        submissionAttempted: false,
        retryAfterMs: awaited
            ? AL_SUBMISSION_NOT_READY_RETRY_MS
            : Math.max(AL_SUBMISSION_NOT_READY_RETRY_MS, Math.floor(ageMs / UNOPENED_RECIPIENT_WAIT_AGE_DIVISOR)),
        reason: 'WS connection is not open before native submission'
    };
}
