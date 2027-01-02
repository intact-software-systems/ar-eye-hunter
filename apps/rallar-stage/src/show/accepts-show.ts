import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupPresenceSession, GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';

import type { ShowState } from './show-state.ts';

interface ShowArrival {
    readonly shown: ShowState | undefined;
    readonly received: ShowState;
    readonly senderId: string;
    /** The room the message itself names. */
    readonly messageRoom: GroupRef | undefined;
}

interface ShowRoom {
    readonly group: GroupRef & Pick<GroupSnapshot['group'], 'ownerPrincipalId'>;
    readonly activeSessions: readonly Pick<GroupPresenceSession, 'sessionId' | 'principalId' | 'status'>[];
}

/**
 * Only the host's newest state of this room. The server already lets nobody else publish; this keeps a follower right
 * also if the host ever gave somebody else that right.
 */
export function acceptsShow({ shown, received, senderId, messageRoom }: ShowArrival, room: ShowRoom): boolean {
    const sender = room.activeSessions.find(({ sessionId, status }) => sessionId === senderId && status === 'active');
    return messageRoom !== undefined && isSameGroupRef(messageRoom, room.group) &&
        sender?.principalId === room.group.ownerPrincipalId &&
        (shown === undefined || (shown.phase === 'live' && received.revision > shown.revision));
}
