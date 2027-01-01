import { decodeALAcks } from '../../../al-contracts/ack-bundle/al-ack-bundle.ts';
import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { isALAckTypeId } from '../../../al-contracts/al-control-type-ids.ts';

/** The origin of a message keeps no inbound decision surface for it, so its own acknowledgements are outbound's. */
export function isALOriginAcknowledgement(msg: ALMessage, selfPeerId: string): boolean {
    // Every ACK of one control names the same origin.
    return isALAckTypeId(msg.payload.typeId) && decodeALAcks(msg).right?.[0]?.originPeerId === selfPeerId;
}
