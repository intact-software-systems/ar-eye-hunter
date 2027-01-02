import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

/** Whether both are one list, however long each is: a room can open a list again under the id of an earlier one. */
export function isSameRoomMoveList(left: RoomMoveList, right: RoomMoveList): boolean {
    return left.listId === right.listId && left.openedAtEpochMs === right.openedAtEpochMs;
}
