import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '../../al-contracts/al-frozen-multicast-audience.ts';
import type { ALQosEffectivePolicy } from '../../al-contracts/al-policy.ts';
import { computeALOutboundAttemptsDurationMs } from '../outbound/attempt-deadline/compute-al-outbound-attempt-deadline.ts';
import { toALOutboundAckTrackingPlan } from '../outbound/tracking/to-al-outbound-tracking-plans.ts';

/** An own room send with its frozen audience, and how long its policy has it wait for its receipts over one carrier. */
export interface EdgeOwnSend {
    readonly message: ALMessage;
    readonly receiptWaitMs: number;
}

/**
 * The send as its two ends deliver it: a receipt from each recipient of its frozen audience, kept in memory, and in no
 * order that the relays keep. Undefined for any other message.
 */
export function toEdgeOwnSend(message: ALMessage, effective: ALQosEffectivePolicy): EdgeOwnSend | undefined {
    const { ack, durability, supersedence, ownership } = effective;
    const tracking = toALOutboundAckTrackingPlan(effective, []);
    const isCarried = ack.algo === 'receiver' && durability.algo === 'volatile' && supersedence.algo === 'none' &&
        ownership.algo === 'shared' && message.ordering === undefined &&
        (resolveALFrozenMulticastAudience(message.targets)?.recipientPeerIds.length ?? 0) > 0;
    return tracking === undefined || !isCarried
        ? undefined
        : { message, receiptWaitMs: computeALOutboundAttemptsDurationMs(tracking) };
}
