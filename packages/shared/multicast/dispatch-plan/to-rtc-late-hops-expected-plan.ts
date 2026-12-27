import { isALLogicalReceiptMode } from '../../al-contracts/validate-al-ack-support.ts';
import type { ALOutboundDispatchPlan } from '../../alm/outbound/al-outbound-message-runtime.ts';
import type { ALOutboundTransportMessage } from '../../alm/outbound/al-outbound-transport-message.ts';

/**
 * A `hop` or `subtree` receipt over the hops the plan sends to, and over late children it sends none to: a child whose
 * earlier copy still waits for its channel or has just left, or one left out. The receipt then never confirms the
 * message without them. Under `receiver` and `leader` it expects logical recipients, a late child among them.
 */
export function toRtcLateHopsExpectedPlan(
    plan: ALOutboundDispatchPlan<ALOutboundTransportMessage>,
    lateChildPeerIds: readonly string[]
): ALOutboundDispatchPlan<ALOutboundTransportMessage> {
    const { ackTracking } = plan;
    return ackTracking === undefined || isALLogicalReceiptMode(ackTracking.mode) || lateChildPeerIds.length === 0
        ? plan
        : {
            ...plan,
            ackTracking: {
                ...ackTracking,
                expectedPeerIds: [...new Set([...ackTracking.expectedPeerIds, ...lateChildPeerIds])]
            }
        };
}
