import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import type { RoomMatchReport } from '@shared/api/room-move-lists/room-match-report.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import {
    isRoomMatchConnected,
    resolveRoomMatchSeat,
    type RoomMatchRules,
    type RoomMatchState
} from './room-match-state.ts';

/** The one change that the list still needs from this page, or null. */
export function resolveRoomMatchChange(state: RoomMatchState, rules: RoomMatchRules): RoomMoveListChange | null {
    const { principalId, isFull, list, moves, ownMove } = state;
    const { matchId: listId, rulesId } = rules;
    if (!isRoomMatchConnected(state) || principalId === undefined) {
        return null;
    }
    if (list?.listId !== listId) {
        return isFull ? { action: 'open', listId, rulesId } : null;
    }
    if (list.rulesId !== rulesId || resolveRoomMatchSeat(state) === null) {
        return null;
    }
    const report = computeRoomMatchReport(list, moves, rules);
    if (report !== null) {
        return hasRoomMatchReport(state)
            ? null
            : { action: 'report', listId, lastNumber: list.lastNumber, value: report };
    }
    return ownMove && { action: 'append', listId, expectedNumber: ownMove.expectedNumber, value: ownMove.value };
}

/** What this page reports: each seated player's rank, in seat order. Null while the match goes on. */
export function computeRoomMatchReport(
    { seats }: RoomMoveList,
    moves: readonly RoomMoveList.Move[],
    { computeRanks }: RoomMatchRules
): ApiJsonObject | null {
    const ranks = computeRanks(moves);
    if (ranks !== null && ranks.length !== seats.length) {
        throw new TypeError('A finished room match needs a rank for each seat.');
    }
    return ranks && {
        standings: seats.map(({ principalId }, index) => ({ principalId, rank: ranks[index] }))
    } satisfies RoomMatchReport;
}

/** Whether the list has this player's report on its last move. */
export function hasRoomMatchReport(state: RoomMatchState): boolean {
    const seat = resolveRoomMatchSeat(state);
    return state.list?.result?.reports.some((report) => report.seat === seat) ?? false;
}
