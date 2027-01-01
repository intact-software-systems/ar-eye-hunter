import { readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { ROOM_MOVE_LIST_HOST_TOPIC } from '@shared/api/room-move-lists/room-move-list-host-topic.ts';

import type { RallarMessage, RallarTypedMessageChannel } from '../../../messages/rallar-message-contracts.ts';
import type { RallarMessagesOperations } from '../../../messages/rallar-message-operations.ts';
import { decodeRoomMoveListFrame, type RoomMoveListFrame } from './room-move-list-frame.ts';

/** A lost frame is sent again by its owner, so a late one is worth nothing. */
const FRAME_TTL_MS = 5_000;
/** A direct way that does not take a frame in this time is not open to that browser. */
const DIRECT_WAIT_MS = 300;

export namespace RoomMoveListLink {
    /**
     * `direct` goes between the browsers, and as `server` when no direct way is open. `server` passes the server, which
     * stores nothing. `stored` passes the server's own message store: it arrives also where the two browsers are on servers
     * without a link between them, so it is the last resort. `direct-or-stored` answers a stored frame: between the browsers
     * when a direct way is open, and else the one way that is known to arrive.
     */
    export type Route = 'direct' | 'server' | 'stored' | 'direct-or-stored';

    export interface Address {
        readonly sessionId: string;
        readonly route: Route;
    }

    /** An answer goes to `from`, a way that works because the frame came by it. */
    export type Listener = (frame: RoomMoveListFrame, from: Address) => void;
}

/** Carries the list's frames between the browsers of one room. A frame may be lost, doubled or late. */
export class RoomMoveListLink {
    private readonly room: GroupRef;
    private readonly hasDirectWay: () => boolean;
    private readonly channel: RallarTypedMessageChannel<RoomMoveListFrame>;

    /** `hasDirectWay` says whether this browser has a direct connection to any other. */
    constructor(messages: Pick<RallarMessagesOperations, 'room'>, room: GroupRef, hasDirectWay: () => boolean) {
        this.room = room;
        this.hasDirectWay = hasDirectWay;
        this.channel = messages.room<RoomMoveListFrame>({
            topicId: ROOM_MOVE_LIST_HOST_TOPIC,
            typeId: ROOM_MOVE_LIST_HOST_TOPIC,
            roomRef: room,
            purpose: 'command',
            access: 'members'
        });
    }

    send(frame: RoomMoveListFrame, to: RoomMoveListLink.Address): void {
        this.carry(frame, to).catch(() => {
            // A send the page cannot make now is a lost frame.
        });
    }

    listen(listener: RoomMoveListLink.Listener): () => void {
        const receive = (message: RallarMessage<RoomMoveListFrame>, route: RoomMoveListLink.Route): void => {
            const room = readALTargetGroupRef(message.raw);
            const frame = room && isSameGroupRef(room, this.room) ? decodeFrameOrNull(message.payload) : null;
            if (frame !== null) {
                listener(frame, { sessionId: message.senderId, route });
            }
        };
        const stops = [
            this.channel.onRtc((_payload, message) => receive(message, 'direct')),
            this.channel.onWs((_payload, message) =>
                receive(message, message.raw.delivery?.reliability === 'fast' ? 'server' : 'direct-or-stored')
            )
        ];
        return () => stops.forEach((stop) => stop());
    }

    private async carry(frame: RoomMoveListFrame, { sessionId, route }: RoomMoveListLink.Address): Promise<void> {
        const common = { ack: 'none', ttlMs: FRAME_TTL_MS, peerId: sessionId } as const;
        const isDirectFirst = route === 'direct' || route === 'direct-or-stored';
        if (isDirectFirst && this.hasDirectWay()) {
            const sent = await this.channel.send(frame, { ...common, strategy: 'rtc', reliability: 'best-effort' });
            const { lifecycle } = await sent.wait({ timeoutMs: DIRECT_WAIT_MS });
            if (lifecycle.state === 'transport-accepted') {
                return;
            }
            sent.cancel();
        }
        const reliability = route === 'direct' || route === 'server' ? 'fast' : 'best-effort';
        await this.channel.send(frame, { ...common, strategy: 'ws', reliability });
    }
}

/** Every further attempt takes a way that reaches more. `attempt` starts at one. */
export function toRoomMoveListRoute(attempt: number): RoomMoveListLink.Route {
    return attempt === 1 ? 'direct' : attempt === 2 ? 'server' : 'stored';
}

/** Null for a frame of another version or a broken one: the sender hears nothing and the list stays as it is. */
function decodeFrameOrNull(payload: unknown): RoomMoveListFrame | null {
    try {
        return decodeRoomMoveListFrame(payload);
    }
    catch {
        return null;
    }
}
