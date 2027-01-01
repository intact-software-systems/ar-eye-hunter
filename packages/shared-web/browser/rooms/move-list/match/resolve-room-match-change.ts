import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import type { RoomMatchReport } from '@shared/api/room-move-lists/room-match-report.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import { hasOwnRoomReport } from '../has-own-room-report.ts';
import {
    isRoomMatchConnected,
    resolveRoomMatchListId,
    resolveRoomMatchSeat,
    type RoomMatchRules,
    type RoomMatchState
} from './room-match-state.ts';

/** What a match asks of its list. */
export type RoomMatchChange = RoomMoveListChange;

/** The one change that the list still needs from this page, or null. */
export function resolveRoomMatchChange(state: RoomMatchState, rules: RoomMatchRules): RoomMatchChange | null {
    const { principalId, isPlayer, isFull, list, moves, ownChange } = state;
    const { matchId, rulesId } = rules;
    const listId = resolveRoomMatchListId(state, rules);
    if (!isRoomMatchConnected(state) || principalId === undefined) {
        return null;
    }
    if (list?.listId !== listId) {
        // A court's own rule asks for every player. Another room's list must not open without one who just left.
        const seats = matchId === null ? { seatCount: state.capacity } : {};
        return isFull && isPlayer ? { action: 'open', listId, rulesId, ...seats } : null;
    }
    if (list.rulesId !== rulesId || resolveRoomMatchSeat(state) === null) {
        return null;
    }
    const report = computeRoomMatchReport(list, moves, rules);
    if (report !== null) {
        return hasOwnRoomReport(list, principalId)
            ? null
            : { action: 'report', listId, lastNumber: list.lastNumber, value: report };
    }
    return ownChange && ownChange.request;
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
