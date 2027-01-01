import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import { resolveRoomMoveListSeat } from '@shared/api/room-move-lists/room-move-list.ts';

import type { RoomMoveListLog } from './room-move-list-log.ts';

export interface AcceptedRoomMove {
    readonly change: RoomMoveListChange.Append;
    readonly outcome: RoomMoveListChange.Appended;
}

/** The move this player's request added. The log carries the request ID, so every later host knows it too. */
export function findAcceptedRoomMove(
    log: RoomMoveListLog | null,
    principalId: string,
    requestId: string
): AcceptedRoomMove | undefined {
    if (log === null) {
        return undefined;
    }
    const { listId } = log.list;
    const seat = resolveRoomMoveListSeat(log.list, principalId);
    const accepted = log.entries.findLast(({ change }) =>
        change.kind === 'move' && change.requestId === requestId && change.move.seat === seat
    )?.change;
    return accepted?.kind === 'move'
        ? {
            change: { action: 'append', listId, expectedNumber: accepted.move.number, value: accepted.move.value },
            outcome: { status: 'appended', move: accepted.move }
        }
        : undefined;
}
