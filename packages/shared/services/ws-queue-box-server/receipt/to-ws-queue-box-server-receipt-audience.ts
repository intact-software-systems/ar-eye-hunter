import { isRoomScopedALMessage, type ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALReceiptRecordOpening } from '../../../alm/receipt-record/al-receipt-record-rows.ts';
import type { WsServerRoomAudience } from '../ws-queue-box-server-contracts.ts';

/** The snapshot version of a receipt that read no room; a room's frozen audience is read at version 1 or later. */
export const WS_QUEUE_BOX_SERVER_NO_ROOM_SNAPSHOT_VERSION = 0;

/** The sessions one receipt answers for, at the room snapshot version they were read at. */
export interface WsQueueBoxServerReceiptAudience {
    readonly recipientPeerIds: readonly string[];
    readonly snapshotVersion: number;
}

/** The addressee of a unicast that names no room, sent to another session than its origin; undefined otherwise. */
export function toWsQueueBoxServerRoomLessAddressee(message: ALMessage, originPeerId: string): string | undefined {
    const targets = message.targets;
    return targets?.mode === 'unicast' && !isRoomScopedALMessage(message) && targets.toPeerId !== originPeerId
        ? targets.toPeerId
        : undefined;
}

/**
 * The audience a WS client's send opens its receipt for: its room's, when its authority read one, else the addressee
 * alone of a unicast that names no room, at the version that says no room was read. None for any other send.
 */
export function toWsQueueBoxServerReceiptAudience(
    message: ALMessage,
    originPeerId: string,
    roomAudience: WsServerRoomAudience | undefined
): WsQueueBoxServerReceiptAudience | undefined {
    if (roomAudience !== undefined) {
        return roomAudience;
    }
    const addressee = toWsQueueBoxServerRoomLessAddressee(message, originPeerId);
    return addressee === undefined
        ? undefined
        : { recipientPeerIds: [addressee], snapshotVersion: WS_QUEUE_BOX_SERVER_NO_ROOM_SNAPSHOT_VERSION };
}

/** A client's receipt that read no room: its addressee is proven in the scope its origin authenticated in. */
export function isWsQueueBoxServerRoomLessReceipt(opening: ALReceiptRecordOpening, serverPeerId: string): boolean {
    return opening.snapshotVersion === WS_QUEUE_BOX_SERVER_NO_ROOM_SNAPSHOT_VERSION &&
        opening.originPeerId !== serverPeerId;
}
