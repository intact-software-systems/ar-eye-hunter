import type { PrincipalId } from '@shared/api/group-types.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

/** Whether the list has this player's report on its last move. */
export function hasOwnRoomReport({ seats, result }: RoomMoveList, principalId: PrincipalId | undefined): boolean {
    const seat = seats.find((candidate) => candidate.principalId === principalId)?.seat;
    return result?.reports.some((report) => report.seat === seat) ?? false;
}
