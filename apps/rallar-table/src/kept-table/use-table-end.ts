import { useEffect, useEffectEvent } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import type { GroupSnapshot, PrincipalId } from '@shared/api/group-types.ts';

import type { TableRoom } from '../table-room.ts';

/**
 * `friend-left`: the player in the other seat gave it up. `friend-left-early`: the only friend who could enter left before
 * the game started. `closed`: the room is gone, and nobody can tell why.
 */
export type TableEnd = 'friend-left' | 'friend-left-early' | 'closed';

/**
 * Notices that the table ended, also while this page was away. `friend` holds the other seat of the game. It is null
 * before the game starts: until then a friend with a link may come and go while the creator waits. It is undefined while
 * the page does not know whether the game started.
 */
export function useTableEnd(
    { room, creator }: TableRoom,
    friend: PrincipalId | null | undefined,
    ended: (end: TableEnd) => void
) {
    const check = useEffectEvent(() => {
        const snapshot = room.snapshot();
        const end = snapshot && resolveTableEnd(snapshot, { creator, friend, me: rallar.session()?.clientId });
        if (end) {
            ended(end);
        }
    });
    useEffect(() => rallar.rooms.onChange(() => check(), { emitCurrent: false }), [room]);
    useEffect(() => check(), [friend, room]);
}

interface Seats extends Pick<TableRoom, 'creator'> {
    readonly friend: PrincipalId | null | undefined;
    readonly me: PrincipalId | undefined;
}

function resolveTableEnd({ group, members }: GroupSnapshot, { creator, friend, me }: Seats): TableEnd | undefined {
    const others = members.filter(({ principalId, status }) => principalId !== me && status === 'active');
    if (group.status !== 'active') {
        return 'closed';
    }
    if (friend) {
        return others.some(({ principalId }) => principalId === friend) ? undefined : 'friend-left';
    }
    if (others.length > 0) {
        return undefined;
    }
    if (!creator) {
        return 'closed';
    }
    // A guest comes back with the link, and a friend with the code. A direct invitation counts once.
    const canFriendEnter = group.joinMode !== 'invite-only' || group.temporaryPlayerRoom ||
        members.some(({ status }) => status === 'invited');
    return friend === null && !canFriendEnter ? 'friend-left-early' : undefined;
}
