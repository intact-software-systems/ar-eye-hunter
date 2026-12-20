import { isALLogicalReceiptMode } from '../../../al-contracts/validate-al-ack-support.ts';
import type { ALOutboundAdmissionMutation } from '../admission/al-outbound-admission-mutations.ts';
import type { ALOutboundAckTrackingPlan } from '../al-outbound-message-runtime.ts';
import type { ALOutboundCommitDispatchOptions } from '../compute-al-outbound-dispatch.ts';

/** What the end of a message reads of a dispatch: its stored row's end and child hops, and its plan. */
export interface ALOutboundEndedDispatchInput {
    readonly read: {
        readonly storedMessage:
            | {
                readonly ended: boolean;
                readonly policy: { readonly ackTracking: Pick<ALOutboundAckTrackingPlan, 'nextHopPeerIds'> | null; };
            }
            | undefined;
        readonly plan: { readonly ackTracking?: Pick<ALOutboundAckTrackingPlan, 'mode' | 'nextHopPeerIds'>; };
    };
    readonly options: Pick<ALOutboundCommitDispatchOptions, 'retriedForward'>;
}

/**
 * Whether the message's end refuses this dispatch: nothing more is sent for an ended message, but its retried forward
 * to a late-placed hop.
 */
export function isALOutboundEndedForDispatch(input: ALOutboundEndedDispatchInput): boolean {
    return input.read.storedMessage?.ended === true && !isALOutboundLatePlacedRetriedForward(input);
}

/**
 * Whether this dispatch is a relay's retried forward past its message's end: the retried forward of an ended message
 * that the late-placed hop rule lets through. It sends the copy only and leaves the receipt as the end left it, whatever
 * row the end kept: it opens or rewrites no receipt row and arms no timer, so the relay never retries toward the hops
 * it sends to and never settles a receipt for them; the origin's next resend is what serves them again (D1126). Every
 * other retried forward keeps its receipt tracking.
 */
export function isALOutboundPastEndRetriedForward(input: ALOutboundEndedDispatchInput): boolean {
    return input.read.storedMessage?.ended === true && isALOutboundLatePlacedRetriedForward(input);
}

/** The marker of a dispatch's send effects: `pastEnd` only on a past-end retried forward, whose guard sends it (D1126). */
export function toALOutboundPastEndMarker(input: ALOutboundEndedDispatchInput): { readonly pastEnd?: true; } {
    return isALOutboundPastEndRetriedForward(input) ? { pastEnd: true } : {};
}

/**
 * Whether the sent row a dispatch writes is ended: the dispatch completes its receipt, or the message already ended,
 * which stays ended (D686) also through a relay's past-end retried forward (D1126).
 */
export function isALOutboundSentRowEnded(
    storedMessage: { readonly ended: boolean; } | undefined,
    completesReceipt: boolean
): boolean {
    return completesReceipt || storedMessage?.ended === true;
}

/**
 * Whether a commit itself ended its message: it wrote the sent row ended, and the row had not ended before. The
 * past-end retried forward of an ended message keeps the marker and so ends nothing (D1126).
 */
export function isALOutboundEndedByCommit(
    storedMessage: { readonly ended: boolean; } | undefined,
    mutations: readonly ALOutboundAdmissionMutation[]
): boolean {
    return storedMessage?.ended !== true &&
        mutations.some((mutation) => mutation.kind === 'set-sent-message' && mutation.ended);
}

/**
 * A relay's retried forward of the copy its parent resent under a `receiver` or `leader` receipt, through hops its
 * ended forward record never expected: a layout accepted since the record ended placed a recipient below the relay
 * that the origin still waits on, and the parent's resend is the only copy that reaches it (D1126). A child the record
 * already expected, one whose answer never came, is still refused (D686), and so is a retry that sends through such a
 * child beside a late-placed hop: a copy is opaque here, so the dispatch is judged whole. Only the relay's
 * retransmission of a copy it admitted from its parent (`retransmitAdmittedMessage`, which only `forwardRetriedCopy`
 * calls) marks a dispatch `retriedForward`, and an admitted copy is always another sender's message, so the origin's
 * own resends of an ended message are still refused.
 */
function isALOutboundLatePlacedRetriedForward(input: ALOutboundEndedDispatchInput): boolean {
    const { read, options } = input;
    const tracking = read.plan.ackTracking;
    if (options.retriedForward !== true || tracking === undefined || !isALLogicalReceiptMode(tracking.mode)) {
        return false;
    }
    const forwardedHopPeerIds = read.storedMessage?.policy.ackTracking?.nextHopPeerIds ?? [];
    return tracking.nextHopPeerIds.length > 0 &&
        tracking.nextHopPeerIds.every((peerId) => !forwardedHopPeerIds.includes(peerId));
}
