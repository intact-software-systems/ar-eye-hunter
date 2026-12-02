import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALInboundAdmissionStore } from '../../../alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundMessageReference } from '../../../alm/inbound/al-inbound-canonical-message.ts';
import type { StateScope } from '../../../api/state-types.ts';
import { toWsQueueBoxServerRoomLessAddressee } from './to-ws-queue-box-server-receipt-audience.ts';

/** What the store that admitted a WS client's send holds of it: whom it was admitted to, and from which scope. */
export interface WsQueueBoxServerIngressAdmission {
    /** The audience its room admitted, or the addressee alone of a unicast that names no room. */
    readonly recipientPeerIds: readonly string[];
    /** The scope its origin's connection authenticated in. */
    readonly authenticatedScope: StateScope;
}

export interface ReadWsQueueBoxServerIngressAdmissionInput {
    /** The stores a send may be admitted in, in the order they are read: the memory pair first, when there is one. */
    readonly stores: readonly Pick<ALInboundAdmissionStore, 'readMessageProvenance' | 'readDeliverySurface'>[];
    readonly reference: ALInboundMessageReference;
    readonly nowMs: number;
    /** Whether the stored message asks the server for a receipt it aggregates (`resolveWsQueueBoxServerReceiptTerms`). */
    readonly asksReceipt: (message: ALMessage, originPeerId: string) => boolean;
}

/**
 * The first admission a store holds of the origin's send. A room send's audience is on its provenance; a unicast that
 * names no room stored none, so its stored message names its addressee, admitted only when that message asks a receipt.
 * Undefined when no store holds an admission of it from that origin, or when the send is neither.
 */
export async function readWsQueueBoxServerIngressAdmission(
    { stores, reference, nowMs, asksReceipt }: ReadWsQueueBoxServerIngressAdmissionInput
): Promise<WsQueueBoxServerIngressAdmission | undefined> {
    for (const store of stores) {
        const owner = await store.readMessageProvenance(reference);
        const source = owner?.source;
        if (source?.kind !== 'ws-client' || source.peerId !== reference.senderId) {
            continue;
        }
        if (source.groupRecipientPeerIds !== undefined) {
            return { recipientPeerIds: source.groupRecipientPeerIds, authenticatedScope: source.authenticatedScope };
        }
        const stored = await store.readDeliverySurface(reference, nowMs);
        const addressee = stored === undefined || !asksReceipt(stored.msg, reference.senderId)
            ? undefined
            : toWsQueueBoxServerRoomLessAddressee(stored.msg, reference.senderId);
        if (addressee !== undefined) {
            return { recipientPeerIds: [addressee], authenticatedScope: source.authenticatedScope };
        }
    }
    return undefined;
}
