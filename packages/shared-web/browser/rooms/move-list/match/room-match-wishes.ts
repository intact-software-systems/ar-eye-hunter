import { isRoomMoveListInUse } from '@shared/api/room-move-lists/is-room-move-list-in-use.ts';

import { isRoomMatchConnected, type RoomMatchRules, type RoomMatchState } from './room-match-state.ts';

/** Whether this page's player may start a match with the players present now. */
export function mayStartRoomMatch(state: RoomMatchState): boolean {
    return isRoomMatchConnected(state) && state.isPresentPlayer && state.hasEnoughPlayers;
}

/** Whether this page's player may ask for the next match: the present one has a result, or all its players left. */
export function mayPlayRoomMatchAgain(
    { isPresentPlayer, list, presentPlayerIds }: RoomMatchState,
    { matchId }: RoomMatchRules
): boolean {
    return matchId === null && isPresentPlayer && list !== null && !isRoomMoveListInUse(list, presentPlayerIds);
}

/** A start ends once the player may not start. A wish for the next match ends once the present one goes on. */
export function endLapsedWishes(state: RoomMatchState): RoomMatchState {
    const { list, presentPlayerIds, isStarting, nextListId } = state;
    return {
        ...state,
        isStarting: isStarting && mayStartRoomMatch(state),
        nextListId: list !== null && isRoomMoveListInUse(list, presentPlayerIds) ? null : nextListId
    };
}
