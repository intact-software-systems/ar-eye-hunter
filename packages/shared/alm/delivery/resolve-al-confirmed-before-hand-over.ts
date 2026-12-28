import type { ALReceiptMode } from '../../al-contracts/al-policy.ts';
import { isALLogicalReceiptMode } from '../../al-contracts/validate-al-ack-support.ts';
import type { ALDeliveryEvidence } from './al-delivery-lifecycle.ts';

/**
 * The recipients the left carrier's receipt confirmed, which the hand-over did not ask the server for: every confirmed
 * recipient the new receipt does not expect. They stay confirmed beside it. A receipt over next hops keeps nobody,
 * since it says nothing about recipients.
 */
export function resolveALConfirmedBeforeHandOver(
    evidence: ALDeliveryEvidence,
    mode: ALReceiptMode,
    expectedPeerIds: readonly string[]
): readonly string[] {
    return evidence.carrierFallback === undefined || !isALLogicalReceiptMode(mode)
        ? []
        : evidence.confirmedRecipientPeerIds.filter((peerId) => !expectedPeerIds.includes(peerId));
}
