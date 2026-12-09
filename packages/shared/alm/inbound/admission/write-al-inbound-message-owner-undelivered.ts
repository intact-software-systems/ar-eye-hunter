import type { ALAdmissionWriteContext } from '../../al-admission-backend.ts';
import type { ALInboundUndeliveredOwnerMutation } from '../al-inbound-admission-store.ts';
import { readALInboundMessageOwner, toALInboundMessageOwnerKey } from '../al-inbound-source-validation.ts';
import { markALInboundVolatileOwnerTerminal } from '../lane/al-inbound-live-id-marker.ts';

/**
 * The owner row is read in the write's transaction, so a store that conditions each write on the revision its read
 * saw conflicts with any write to the row between the two. The row it rewrites on the volatile lane stays the sweep's
 * to reclaim, and the marker that outlives it restates the delivery.
 */
export async function writeALInboundMessageOwnerUndelivered(
    transaction: ALAdmissionWriteContext,
    namespace: string,
    mutation: ALInboundUndeliveredOwnerMutation
): Promise<void> {
    const { msgId, senderId, liveIdMarkerExpireAtTimestamp } = mutation;
    const owner = await readALInboundMessageOwner({ database: transaction, namespace, msgId, senderId });
    if (owner?.deliveredLocally !== true) {
        return;
    }
    await transaction.set(
        toALInboundMessageOwnerKey(namespace, msgId, senderId),
        { ...owner, deliveredLocally: false },
        mutation.expireAtTimestamp
    );
    if (liveIdMarkerExpireAtTimestamp !== null) {
        await markALInboundVolatileOwnerTerminal(transaction, namespace, {
            kind: 'mark-terminal-volatile-msg-owner',
            msgId,
            senderId,
            liveIdMarker: { deliveredLocally: false },
            liveIdMarkerExpireAtTimestamp
        });
    }
}
