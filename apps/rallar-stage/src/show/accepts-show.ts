import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupPresenceSession, GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';

import { isNewerLine, type GuestLine } from './guest-line.ts';
import type { ShowState } from './show-state.ts';

interface Arrival<T> {
    readonly shown: ShowState | undefined;
    readonly received: T;
    readonly senderId: string;
    /** The room the message itself names. */
    readonly messageRoom: GroupRef | undefined;
}

interface ShowRoom {
    readonly group: GroupRef & Pick<GroupSnapshot['group'], 'ownerPrincipalId'>;
    readonly activeSessions: readonly Pick<GroupPresenceSession, 'sessionId' | 'principalId' | 'status'>[];
}

/** Only the host's newest state of this room. A guest on stage may send on the same topic, but never a state. */
export function acceptsShow(arrival: Arrival<ShowState>, room: ShowRoom): boolean {
    const { shown, received } = arrival;
    return resolveSender(arrival, room) === room.group.ownerPrincipalId &&
        (shown === undefined || (shown.phase === 'live' && received.revision > shown.revision));
}

/**
 * Only the newest line of the guest on stage, and of this turn. Each page decides by the show it has, since the server
 * and the other devices let a line through until they know that the right to send is gone.
 */
export function acceptsGuestLine(arrival: Arrival<GuestLine>, room: ShowRoom): boolean {
    const { shown, received } = arrival;
    return shown?.phase === 'live' && shown.scene.kind === 'guest' && shown.scene.turnId === received.turnId &&
        resolveSender(arrival, room) === shown.scene.principalId && isNewerLine(received.line, shown.scene);
}

/** Who sent a message for this room, by the session that the platform has proven. */
function resolveSender(
    { senderId, messageRoom }: Pick<Arrival<ShowState>, 'senderId' | 'messageRoom'>,
    room: ShowRoom
): string | undefined {
    return messageRoom && isSameGroupRef(messageRoom, room.group)
        ? room.activeSessions.find(({ sessionId, status }) => sessionId === senderId && status === 'active')
            ?.principalId
        : undefined;
}
