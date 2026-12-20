import { isALLogicalReceiptMode } from '../../../al-contracts/validate-al-ack-support.ts';
import type { ComputeALOutboundDispatchInput } from '../compute-al-outbound-dispatch.ts';

type ALOutboundRetriedForwardInput<TPrepared> = Pick<ComputeALOutboundDispatchInput<TPrepared>, 'read' | 'options'>;

/** Whether the message's end refuses this dispatch: nothing more is sent for an ended message, but its retried forward. */
export function isALOutboundEndedForDispatch<TPrepared>(input: ALOutboundRetriedForwardInput<TPrepared>): boolean {
    return input.read.storedMessage?.ended === true && !isALOutboundLogicalRetriedForward(input);
}

/**
 * Whether this dispatch is a relay's copy-bearing retried forward with no receipt row open: one sent after the relay's
 * own receipt ended. It sends the copy only and opens no receipt row and no timer, so the relay never retries toward
 * the hops it sends to and never settles a receipt for them; the origin's next resend is what serves them again
 * (D1126).
 */
export function isALOutboundReceiptlessRetriedForward<TPrepared>(
    input: ALOutboundRetriedForwardInput<TPrepared>
): boolean {
    const { read, options } = input;
    return options.retriedForward === true && read.pendingAck === undefined && read.plan.preparedMessages.length > 0;
}

/**
 * A relay's retried forward of the copy its parent resent under a `receiver` or `leader` receipt: a layout accepted
 * since the relay's forward record ended placed a recipient below the relay that the origin still waits on, and the
 * parent's resend is the only copy that reaches it (D1126). Only the relay's retransmission of a copy it admitted from
 * its parent (`retransmitAdmittedMessage`, which only `forwardRetriedCopy` calls) marks a dispatch `retriedForward`,
 * and an admitted copy is always another sender's message, so the origin's own resends of an ended message are still
 * refused.
 */
function isALOutboundLogicalRetriedForward<TPrepared>(input: ALOutboundRetriedForwardInput<TPrepared>): boolean {
    const mode = input.read.plan.ackTracking?.mode;
    return input.options.retriedForward === true && mode !== undefined && isALLogicalReceiptMode(mode);
}
