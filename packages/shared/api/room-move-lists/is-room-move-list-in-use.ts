import type { PrincipalId } from '../group-types.ts';
import type { RoomMoveList } from './room-move-list.ts';

/** Whether another list must wait for this one: nobody reported its result, and one of its seats has a present player. */
export function isRoomMoveListInUse(
    { result, seats }: Pick<RoomMoveList, 'result' | 'seats'>,
    presentPlayerIds: readonly PrincipalId[]
): boolean {
    return result === null && seats.some(({ principalId }) => presentPlayerIds.includes(principalId));
}
