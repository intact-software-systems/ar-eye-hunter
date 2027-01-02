import type { RallarMessage } from '@shared-web/browser/rallar.ts';
import { readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupPresenceSession, GroupRef } from '@shared/api/group-types.ts';

export interface SenderRoom {
    readonly group: GroupRef;
    readonly activeSessions: readonly Pick<GroupPresenceSession, 'sessionId' | 'principalId' | 'status'>[];
}

/**
 * Who sent a message for this room, by the session that the platform has proven and never by anything the message says.
 * Undefined for a message of another room and for a sender who is not in this one.
 */
export function resolveSender(
    message: Pick<RallarMessage, 'senderId' | 'raw'>,
    room: SenderRoom
): string | undefined {
    return isForRoom(message, room.group)
        ? room.activeSessions.find(({ sessionId, status }) => sessionId === message.senderId && status === 'active')
            ?.principalId
        : undefined;
}

/** By the room that the message itself names. */
export function isForRoom({ raw }: Pick<RallarMessage, 'raw'>, roomRef: GroupRef): boolean {
    const messageRoom = readALTargetGroupRef(raw);
    return messageRoom !== undefined && isSameGroupRef(messageRoom, roomRef);
}
