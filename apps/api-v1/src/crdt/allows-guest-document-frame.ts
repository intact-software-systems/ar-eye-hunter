import { decodeJsonWireText, type JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { ROOM_GUEST_DOCUMENT_PUBLISHER, roomGuestDocumentMatches, readRoomDocumentDirectorEpoch, roomGuestDocumentPolicy } from '@shared/crdt/room-guest-document.ts';
import { isRallarCrdtDocumentRef, RALLAR_CRDT_APPEND_RESPONSE_TYPE_ID, RALLAR_CRDT_UPDATE_TYPE_ID } from '@shared/crdt/mod.ts';
import { mayWriteRoomDocument } from './may-write-room-document.ts';
import { type ALMessage, readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { resolveRoomGuestSeat } from '@shared-server/http/room-guest-request.ts';
import type { GuestRoomFrameContext } from '../runtime/room-guest-frame-policy.ts';

export function allowsGuestDocumentFrame(message: ALMessage, context: GuestRoomFrameContext): boolean {
    const { snapshot, guest, direction, now } = context;
    if (!snapshot.group.temporaryPlayerRoom || resolveRoomGuestSeat(guest, snapshot, now) !== 'room') return false;
    let payload: JsonWireValue;
    try { payload = decodeJsonWireText(message.payload.resource, 'Guest document frame'); }
    catch { return false; }
    if (!payload || typeof payload !== 'object' || !('document' in payload) || !isRallarCrdtDocumentRef(payload.document)) return false;
    const document = payload.document;
    const generation = snapshot.group.metadata.roomDocumentGeneration;
    const policy = roomGuestDocumentPolicy(document, context.policies ?? []);
    if (typeof generation !== 'number' || !roomGuestDocumentMatches({ document, room: guest.roomRef, generation, access: policy })) return false;
    const target = readALTargetGroupRef(message);
    const sameRoom = target !== undefined && isSameGroupRef(target, guest.roomRef);
    const type = message.payload.typeId;
    if (direction === 'inbound') {
        return sameRoom && type === RALLAR_CRDT_UPDATE_TYPE_ID && mayWriteRoomDocument({
            snapshot, policy, generation, documentId: document.documentId, nowEpochMs: now,
            principalId: guest.clientId, sessionId: guest.sessionId,
            expectedDirectorEpoch: readRoomDocumentDirectorEpoch(payload)
        });
    }
    const reply = message.targets?.mode === 'unicast' && message.targets.toPeerId === guest.sessionId;
    if (message.id.senderId !== ROOM_GUEST_DOCUMENT_PUBLISHER) return false;
    return type === RALLAR_CRDT_APPEND_RESPONSE_TYPE_ID ? reply : type === RALLAR_CRDT_UPDATE_TYPE_ID && sameRoom;
}
