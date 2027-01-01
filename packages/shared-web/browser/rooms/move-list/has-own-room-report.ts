import type { PrincipalId } from '@shared/api/group-types.ts';
import { resolveRoomMoveListSeat, type RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

/** Whether the list has this player's report on its last move. */
export function hasOwnRoomReport(list: RoomMoveList, principalId: PrincipalId | undefined): boolean {
    const seat = resolveRoomMoveListSeat(list, principalId);
    return list.result?.reports.some((report) => report.seat === seat) ?? false;
}
