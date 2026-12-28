import type { ALOutboundPendingAckSnapshot } from '../../al-runtime-state-snapshots.ts';
import type { ALOutboundRepairReadDto } from '../admission/al-outbound-admission-store.ts';
import { toALOutboundReceiptClasses } from '../control/to-al-outbound-receipt-classes.ts';

/**
 * The child hops a relay's forward row re-sends to at a retry deadline: those that answered not yet in sync while the
 * receipt still owes their recipient; undefined for none. A relay cannot re-plan the copy it forwarded, which only its
 * origin can: every other child got the copy, and the origin's own retry carries anything the relay never forwarded.
 */
export function toALOutboundNotInSyncChildPeerIds<TPrepared>(
    read: ALOutboundRepairReadDto<TPrepared>,
    pending: ALOutboundPendingAckSnapshot
): readonly string[] | undefined {
    const owedPeerIds = toALOutboundReceiptClasses(pending).unconfirmedPeerIds;
    const childPeerIds = read.storedMessage?.policy.ackTracking?.nextHopPeerIds ?? [];
    const notInSyncChildPeerIds = read.nacks
        .filter((nack) =>
            nack.reason === 'not-yet-in-sync' && childPeerIds.includes(nack.fromPeerId) &&
            owedPeerIds.includes(nack.logicalRecipientPeerId)
        )
        .map((nack) => nack.fromPeerId);
    return notInSyncChildPeerIds.length === 0 ? undefined : [...new Set(notInSyncChildPeerIds)];
}
