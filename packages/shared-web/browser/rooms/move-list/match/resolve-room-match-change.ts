import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import type { RoomMatchReport } from '@shared/api/room-move-lists/room-match-report.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import { hasOwnRoomReport } from '../has-own-room-report.ts';
import {
    isRoomMatchConnected,
    isRoomMatchOpening,
    resolveRoomMatchListId,
    resolveRoomMatchSeat,
    type RoomMatchRules,
    type RoomMatchState
} from './room-match-state.ts';

/** The one change that the list still needs from this page, or null. */
export function resolveRoomMatchChange(state: RoomMatchState, rules: RoomMatchRules): RoomMoveListChange | null {
    const { principalId, isPresentPlayer, list, moves, ownChange } = state;
    const { matchId, rulesId, minimumPlayers } = rules;
    if (!isRoomMatchConnected(state)) {
        return null;
    }
    const isSeated = list !== null && (matchId === null || matchId === list.listId) && list.rulesId === rulesId &&
        resolveRoomMatchSeat(state) !== null;
    const report = isSeated ? computeRoomMatchReport(list, moves, rules) : null;
    // Also after `playAgain`, because the next list deletes this one.
    if (
        isSeated && report !== null && list.result?.status !== 'agreed' && !hasOwnRoomReport(list, principalId)
    ) {
        return { action: 'report', listId: list.listId, lastNumber: list.lastNumber, value: report };
    }
    const listId = resolveRoomMatchListId(state, rules);
    if (list?.listId !== listId) {
        // A court's own rule knows how many players it needs. Another room's list must not open without one who just left.
        const seats = matchId === null && minimumPlayers === undefined ? { seatCount: state.capacity } : {};
        return isPresentPlayer && isRoomMatchOpening(state, rules)
            ? { action: 'open', listId, rulesId, ...seats }
            : null;
    }
    return isSeated && report === null && ownChange ? ownChange.request : null;
}

/** What this page reports: each seated player's rank, in seat order. Null while the match goes on. */
export function computeRoomMatchReport(
    list: RoomMoveList,
    moves: readonly RoomMoveList.Move[],
    { computeRanks }: RoomMatchRules
): ApiJsonObject | null {
    const { seats } = list;
    const ranks = computeRanks(moves, list);
    if (ranks !== null && ranks.length !== seats.length) {
        throw new TypeError('A finished room match needs a rank for each seat.');
    }
    return ranks && {
        standings: seats.map(({ principalId }, index) => ({ principalId, rank: ranks[index] }))
    } satisfies RoomMatchReport;
}
