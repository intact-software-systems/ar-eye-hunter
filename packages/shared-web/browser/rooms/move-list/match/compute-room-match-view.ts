import type { PrincipalId } from '@shared/api/group-types.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import { hasOwnRoomReport } from '../has-own-room-report.ts';
import { computeRoomMatchReport } from './resolve-room-match-change.ts';
import {
    isRoomMatchConnected,
    resolveRoomMatchSeat,
    type RoomMatchRules,
    type RoomMatchState
} from './room-match-state.ts';

export interface RoomMatchView {
    readonly status: RoomMatchView.Status;
    /** False while this page cannot hear of new moves. What it showed stays, and it comes back by itself. */
    readonly isConnected: boolean;
    /**
     * Why the list cannot be read; null while it can, or while no reason is known. After a failed request it can be the
     * browser's own text, such as `Failed to fetch`.
     */
    readonly error: string | null;
    /** False while another player is away. This player's own moves still count. */
    readonly isFull: boolean;
    /** This player's seat, counted from one; null before the match starts and for everyone without a seat. */
    readonly seat: number | null;
    /** Who holds the seats of the match, in seat order; empty before it starts. The room can have other players by now. */
    readonly players: readonly PrincipalId[];
    readonly moves: readonly RoomMoveList.Move[];
    /** This player's move until the list shows it. `unanswered` is sent again by itself. */
    readonly ownMove: 'sending' | 'unanswered' | null;
    /**
     * Why this player's last move does not count, until the next one. `number-conflict`: another move came first,
     * by any player, this one's other page included.
     */
    readonly refusal: RoomMoveListChange.Refusal | null;
}

export namespace RoomMatchView {
    export type Status =
        /** The match starts once the room is full. */
        | 'waiting-for-players'
        | 'opening'
        | 'playing'
        /** The list was opened for other rules, so this page cannot play it. */
        | 'rules-differ'
        /** The match is over, and the list does not have this player's report yet. */
        | 'reporting'
        /** The match is over, and the list waits for another player's report. */
        | 'report-missing'
        | 'agreed'
        | 'disputed';
}

export function computeRoomMatchView(state: RoomMatchState, rules: RoomMatchRules): RoomMatchView {
    const { fullRoomPlayerCount, error, list, moves, ownMove, refusal } = state;
    return {
        status: computeStatus(state, rules),
        isConnected: isRoomMatchConnected(state),
        error,
        isFull: fullRoomPlayerCount !== null,
        seat: resolveRoomMatchSeat(state),
        players: list?.seats.map(({ principalId }) => principalId) ?? [],
        moves,
        ownMove: ownMove && (ownMove.isUnanswered ? 'unanswered' : 'sending'),
        refusal
    };
}

function computeStatus(state: RoomMatchState, rules: RoomMatchRules): RoomMatchView.Status {
    const { list, fullRoomPlayerCount } = state;
    if (list?.listId !== rules.matchId) {
        return fullRoomPlayerCount === null ? 'waiting-for-players' : 'opening';
    }
    if (list.rulesId !== rules.rulesId) {
        return 'rules-differ';
    }
    const result = list.result?.status;
    if (result === 'agreed' || result === 'disputed') {
        return result;
    }
    if (computeRoomMatchReport(list, state.moves, rules) === null) {
        return 'playing';
    }
    return hasOwnRoomReport(list, state.principalId) ? 'report-missing' : 'reporting';
}
