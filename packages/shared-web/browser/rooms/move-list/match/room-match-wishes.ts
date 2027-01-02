import { isRoomMoveListInUse } from '@shared/api/room-move-lists/is-room-move-list-in-use.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import { computeRoomMatchReport } from './resolve-room-match-change.ts';
import { isRoomMatchConnected, type RoomMatchRules, type RoomMatchState } from './room-match-state.ts';

/** Whether this page's player may start a match with the players present now. */
export function mayStartRoomMatch(state: RoomMatchState): boolean {
    return isRoomMatchConnected(state) && state.isPresentPlayer && state.hasEnoughPlayers;
}

/** Whether this page's player may ask for the next match: the present one is over, or all its players left. */
export function mayPlayRoomMatchAgain(state: RoomMatchState, rules: RoomMatchRules): boolean {
    return rules.matchId === null && state.isPresentPlayer && state.list !== null && !isRoomMatchGoingOn(state, rules);
}

/** A start ends once the player may not start. A wish for the next match ends once the present one goes on. */
export function endLapsedWishes(state: RoomMatchState, rules: RoomMatchRules): RoomMatchState {
    const { isStarting, nextListId } = state;
    return {
        ...state,
        isStarting: isStarting && mayStartRoomMatch(state),
        nextListId: nextListId !== null && isRoomMatchGoingOn(state, rules) ? null : nextListId
    };
}

/**
 * The server's own rule, which knows no game and lets one report end a list. Here a result counts only once the match is
 * over, so that no seat alone makes another player's page end a match that goes on.
 */
function isRoomMatchGoingOn(state: RoomMatchState, rules: RoomMatchRules): boolean {
    const { list, presentPlayerIds } = state;
    return list !== null && isRoomMoveListInUse(
        { seats: list.seats, result: isRoomMatchOver(list, state.moves, rules) ? list.result : null },
        presentPlayerIds
    );
}

/** As the view's status shows it. For a list of other rules only the reports can say so, and one of several seats is not enough. */
function isRoomMatchOver(list: RoomMoveList, moves: readonly RoomMoveList.Move[], rules: RoomMatchRules): boolean {
    const isSettled = list.result?.status === 'agreed' || list.result?.status === 'disputed';
    return isSettled || list.rulesId === rules.rulesId && computeRoomMatchReport(list, moves, rules) !== null;
}
