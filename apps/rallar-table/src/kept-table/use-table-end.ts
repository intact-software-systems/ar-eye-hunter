import { useEffect, useEffectEvent } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import type { GroupSnapshot, PrincipalId } from '@shared/api/group-types.ts';

import type { TableRoom } from '../table-room.ts';

/** `friend-left`: the player in the other seat gave it up. `closed`: the room is gone, and nobody can tell why. */
export type TableEnd = 'friend-left' | 'closed';

/**
 * Notices that the table ended, also while this page was away. `friend` holds the other seat of the game, and is
 * undefined before the game starts: until then a friend may come and go while the creator waits.
 */
export function useTableEnd(
    { room, creator }: TableRoom,
    friend: PrincipalId | undefined,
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
    readonly friend: PrincipalId | undefined;
    readonly me: PrincipalId | undefined;
}

function resolveTableEnd({ group, members }: GroupSnapshot, { creator, friend, me }: Seats): TableEnd | undefined {
    const others = members.filter(({ principalId, status }) => principalId !== me && status === 'active');
    if (group.status !== 'active') {
        return 'closed';
    }
    if (friend !== undefined) {
        return others.some(({ principalId }) => principalId === friend) ? undefined : 'friend-left';
    }
    return creator || others.length > 0 ? undefined : 'closed';
}
