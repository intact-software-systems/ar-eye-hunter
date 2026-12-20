import { isALLogicalReceiptMode } from '../../../al-contracts/validate-al-ack-support.ts';
import type { ALOutboundPendingAckSnapshot } from '../../al-runtime-state-snapshots.ts';
import type { ALOutboundAckTrackingPlan, ALOutboundDispatchPlan } from '../al-outbound-message-runtime.ts';
import type { ALOutboundCommitDispatchOptions } from '../compute-al-outbound-dispatch.ts';

/**
 * What the end of a message reads of a dispatch: its stored row's end and child hops, its open receipt, and its plan.
 */
export interface ALOutboundEndedDispatchInput<TPrepared> {
    readonly read: {
        readonly storedMessage:
            | {
                readonly ended: boolean;
                readonly policy: { readonly ackTracking: Pick<ALOutboundAckTrackingPlan, 'nextHopPeerIds'> | null; };
            }
            | undefined;
        readonly pendingAck?: Pick<ALOutboundPendingAckSnapshot, 'msgId'>;
        readonly plan: Pick<ALOutboundDispatchPlan<TPrepared>, 'preparedMessages'> & {
            readonly ackTracking?: Pick<ALOutboundAckTrackingPlan, 'mode' | 'nextHopPeerIds'>;
        };
    };
    readonly options: Pick<ALOutboundCommitDispatchOptions, 'retriedForward'>;
}

/**
 * Whether the message's end refuses this dispatch: nothing more is sent for an ended message, but its retried forward
 * to a late-placed hop.
 */
export function isALOutboundEndedForDispatch<TPrepared>(input: ALOutboundEndedDispatchInput<TPrepared>): boolean {
    return input.read.storedMessage?.ended === true && !isALOutboundLatePlacedRetriedForward(input);
}

/**
 * Whether this dispatch is a relay's copy-bearing retried forward of an ended message under a `receiver` or `leader`
 * receipt with no receipt row open: one sent after the relay's own receipt ended, which only the late-placed hop rule
 * lets through. It sends the copy only and opens no receipt row and no timer, so the relay never retries toward the
 * hops it sends to and never settles a receipt for them; the origin's next resend is what serves them again (D1126).
 * Every other retried forward keeps its receipt tracking.
 */
export function isALOutboundReceiptlessRetriedForward<TPrepared>(
    input: ALOutboundEndedDispatchInput<TPrepared>
): boolean {
    const { read, options } = input;
    const mode = read.plan.ackTracking?.mode;
    return options.retriedForward === true && read.storedMessage?.ended === true && read.pendingAck === undefined &&
        mode !== undefined && isALLogicalReceiptMode(mode) && read.plan.preparedMessages.length > 0;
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
function isALOutboundLatePlacedRetriedForward<TPrepared>(input: ALOutboundEndedDispatchInput<TPrepared>): boolean {
    const { read, options } = input;
    const tracking = read.plan.ackTracking;
    if (options.retriedForward !== true || tracking === undefined || !isALLogicalReceiptMode(tracking.mode)) {
        return false;
    }
    const forwardedHopPeerIds = read.storedMessage?.policy.ackTracking?.nextHopPeerIds ?? [];
    return tracking.nextHopPeerIds.length > 0 &&
        tracking.nextHopPeerIds.every((peerId) => !forwardedHopPeerIds.includes(peerId));
}
