import type { ALAckAlgo } from '../../../al-contracts/al-policy.ts';
import { isALLogicalReceiptMode } from '../../../al-contracts/validate-al-ack-support.ts';
import type { ALInboundAdmissionObservations } from '../al-inbound-admission-store.ts';
import { toALInboundFirstAdmission } from '../lane/al-inbound-live-id-marker.ts';

export interface IsALInboundBroughtUnderOtherIdInput {
    readonly nowMs: number;
    readonly dedupExpiresAt: number | undefined;
    readonly observations: Pick<ALInboundAdmissionObservations, 'messageOwner' | 'liveIdMarker'>;
    readonly ackAlgo: ALAckAlgo;
}

/**
 * Whether the message came first as, or is, a narrow resend of a message this peer has: its dedup row lives and nothing
 * was admitted under its own id. It is confirmed and passed on like a new one, and not delivered again. A receipted
 * message keeps its owner row as long as it lives, so the row alone never means an admission that was swept.
 */
export function isALInboundBroughtUnderOtherId(input: IsALInboundBroughtUnderOtherIdInput): boolean {
    const { nowMs, dedupExpiresAt, observations, ackAlgo } = input;
    return dedupExpiresAt !== undefined && dedupExpiresAt > nowMs && isALLogicalReceiptMode(ackAlgo) &&
        toALInboundFirstAdmission(observations) === undefined;
}
