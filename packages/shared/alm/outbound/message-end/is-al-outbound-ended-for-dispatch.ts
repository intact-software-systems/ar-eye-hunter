import { isALLogicalReceiptMode } from '../../../al-contracts/validate-al-ack-support.ts';
import type { ComputeALOutboundDispatchInput } from '../compute-al-outbound-dispatch.ts';
import { isALOutboundRelayForwardRow } from '../relay-forward/is-al-outbound-relay-forward-row.ts';

type ALOutboundEndedDispatchInput<TPrepared> = Pick<ComputeALOutboundDispatchInput<TPrepared>, 'read' | 'options'>;

/** Whether the message's end refuses this dispatch: nothing more is sent for an ended message, but for one reopening. */
export function isALOutboundEndedForDispatch<TPrepared>(input: ALOutboundEndedDispatchInput<TPrepared>): boolean {
    return input.read.storedMessage?.ended === true && !isALOutboundRelayRetriedForwardReopen(input);
}

/**
 * A relay's retried forward of the copy its parent resent under a `receiver` or `leader` receipt reopens the relay's
 * ended forward record: a layout accepted since then placed a recipient below the relay that the origin still waits
 * on, and the parent's resend is the only copy that reaches it (D1126). Only the retransmission of an admitted copy's
 * retried forward states the relay's peer, and only a row another sender owns is a forward record, so the origin's own
 * resends never reopen a message.
 */
function isALOutboundRelayRetriedForwardReopen<TPrepared>(input: ALOutboundEndedDispatchInput<TPrepared>): boolean {
    const { read, options } = input;
    const mode = read.plan.ackTracking?.mode;
    return isALOutboundRelayForwardRow(read.msg.id.senderId, options.relayPeerId) && mode !== undefined &&
        isALLogicalReceiptMode(mode);
}
