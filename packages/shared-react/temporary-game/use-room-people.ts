import { rallar } from '@shared-web/browser/rallar.ts';
import { toObservedRoomPresence } from '@shared-web/browser/rooms/move-list/host/to-observed-room-presence.ts';
import { isGroupSpectator } from '@shared/api/group-spectating.ts';
import type { GroupRef, PrincipalId } from '@shared/api/group-types.ts';
import { computePresentRoomPlayers } from '@shared/api/room-move-lists/present-room-players.ts';

import { useRoomSnapshot } from './use-room-snapshot.ts';

/** Who is in the room, as this page sees it. */
export interface RoomPeople {
    /** The present players in the order in which a start seats them. */
    readonly playerIds: readonly PrincipalId[];
    /** Whether this page's own guest only watches. */
    readonly isWatching: boolean;
}

/** Undefined while the page does not know its room or the server's time. */
export function useRoomPeople(roomRef: GroupRef): RoomPeople | undefined {
    const room = useRoomSnapshot(roomRef);
    const now = rallar.deadlineAfter(0);
    if (room === undefined || now === undefined) {
        return undefined;
    }
    const ownId = rallar.session()?.clientId;
    return {
        playerIds: computePresentRoomPlayers(toObservedRoomPresence(room, now), now).map(({ principalId }) =>
            principalId
        ),
        isWatching: isGroupSpectator(room.members.find(({ principalId }) => principalId === ownId))
    };
}
