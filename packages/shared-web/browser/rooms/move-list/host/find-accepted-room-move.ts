import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';

import type { RoomMoveListFrame } from './room-move-list-frame.ts';
import type { RoomMoveListLog } from './room-move-list-log.ts';

export interface AcceptedRoomMove {
    readonly change: RoomMoveListChange.Append;
    readonly outcome: RoomMoveListChange.Appended;
}

/**
 * The move this player's request added. The log carries the request ID, so every later host knows it too. It does not say
 * whether the request named a number, so the accepted change names one only when `change` does.
 */
export function findAcceptedRoomMove(
    log: RoomMoveListLog | null,
    principalId: string,
    { requestId, change: requested }: Pick<RoomMoveListFrame.Change, 'requestId' | 'change'>
): AcceptedRoomMove | undefined {
    if (log === null) {
        return undefined;
    }
    const { listId, seats } = log.list;
    const seat = seats.find((candidate) => candidate.principalId === principalId)?.seat;
    const accepted = log.entries.findLast(({ change }) =>
        change.kind === 'move' && change.requestId === requestId && change.move.seat === seat
    )?.change;
    if (accepted?.kind !== 'move') {
        return undefined;
    }
    const { move } = accepted;
    const isForAnyPlace = requested.action === 'append' && requested.expectedNumber === undefined;
    return {
        change: {
            action: 'append',
            listId,
            ...(isForAnyPlace ? {} : { expectedNumber: move.number }),
            value: move.value
        },
        outcome: { status: 'appended', move }
    };
}
