import { readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import type { RallarMessage, RallarTypedMessageChannel } from '../../../messages/rallar-message-contracts.ts';
import type { RallarMessagesOperations } from '../../../messages/rallar-message-operations.ts';
import { decodeRoomMoveListFrame, type RoomMoveListFrame } from './room-move-list-frame.ts';

const HOST_TOPIC = 'room.move-list-host';
/** A lost frame is sent again by its owner, so a late one is worth nothing. */
const FRAME_TTL_MS = 5_000;

export namespace RoomMoveListLink {
    /** `direct` goes between the browsers, and over the server only when no direct way is open. */
    export type Route = 'direct' | 'server';

    export interface Address {
        readonly sessionId: string;
        readonly route: Route;
    }

    /** An answer goes to `from`, the way the frame came: that way works. */
    export type Listener = (frame: RoomMoveListFrame, from: Address) => void;
}

/** Carries the list's frames between the browsers of one room. A frame may be lost, doubled or late. */
export class RoomMoveListLink {
    private readonly room: GroupRef;
    private readonly channel: RallarTypedMessageChannel<RoomMoveListFrame>;

    constructor(messages: Pick<RallarMessagesOperations, 'room'>, room: GroupRef) {
        this.room = room;
        this.channel = messages.room<RoomMoveListFrame>({
            topicId: HOST_TOPIC,
            typeId: HOST_TOPIC,
            roomRef: room,
            purpose: 'command',
            access: 'members'
        });
    }

    send(frame: RoomMoveListFrame, { sessionId, route }: RoomMoveListLink.Address): void {
        this.channel.send(frame, {
            strategy: route === 'direct' ? 'rtc-with-ws-fallback' : 'ws',
            reliability: 'best-effort',
            ack: 'none',
            ttlMs: FRAME_TTL_MS,
            peerId: sessionId
        }).catch(() => {
            // A send the page cannot make now is a lost frame.
        });
    }

    listen(listener: RoomMoveListLink.Listener): () => void {
        const receive = (message: RallarMessage<RoomMoveListFrame>, route: RoomMoveListLink.Route): void => {
            const room = readALTargetGroupRef(message.raw);
            const frame = room && isSameGroupRef(room, this.room) ? toFrame(message.payload) : null;
            if (frame !== null) {
                listener(frame, { sessionId: message.senderId, route });
            }
        };
        const stops = [
            this.channel.onRtc((_payload, message) => receive(message, 'direct')),
            this.channel.onWs((_payload, message) => receive(message, 'server'))
        ];
        return () => stops.forEach((stop) => stop());
    }
}

/** Null for a frame of another version or a broken one: the sender hears nothing and the list stays as it is. */
function toFrame(payload: unknown): RoomMoveListFrame | null {
    try {
        return decodeRoomMoveListFrame(payload);
    }
    catch {
        return null;
    }
}
