import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '../../al-contracts/al-frozen-multicast-audience.ts';
import type { ALQosEffectivePolicy } from '../../al-contracts/al-policy.ts';
import { isALLogicalReceiptMode } from '../../al-contracts/validate-al-ack-support.ts';
import { computeALOutboundAttemptsDurationMs } from '../outbound/attempt-deadline/compute-al-outbound-attempt-deadline.ts';
import { toALOutboundAckTrackingPlan } from '../outbound/tracking/to-al-outbound-tracking-plans.ts';

/** An own room send with its frozen audience. */
export interface EdgeOwnSend {
    readonly message: ALMessage;
    /** How long its policy has it wait for its receipts over one carrier. */
    readonly receiptWaitMs: number;
    /** Whether the page saves it, so that it goes on after a reload. */
    readonly isSaved: boolean;
}

/**
 * The send as its two ends deliver it: a receipt from each recipient of its frozen audience, or from the leader alone, kept
 * in memory, which a page may save as `local-checkpoint`, sent again when it is missed, with no limit on whom a page
 * passes it on to and in no order that the relays keep. Undefined for any other
 * message. The carrier has refused an exclusive one before.
 */
export function toEdgeOwnSend(message: ALMessage, effective: ALQosEffectivePolicy): EdgeOwnSend | undefined {
    const { ack, durability, fanout, supersedence } = effective;
    const tracking = toALOutboundAckTrackingPlan(effective, []);
    const isSaved = durability.algo === 'local-checkpoint';
    const isCarried = tracking !== undefined && tracking.maxAttempts > 0 && isALLogicalReceiptMode(ack.algo) &&
        (isSaved || durability.algo === 'volatile') &&
        supersedence.algo === 'none' && fanout.algo === 'all' &&
        message.ordering === undefined &&
        (resolveALFrozenMulticastAudience(message.targets)?.recipientPeerIds.length ?? 0) > 0;
    return !isCarried
        ? undefined
        : { message, receiptWaitMs: computeALOutboundAttemptsDurationMs(tracking), isSaved };
}
