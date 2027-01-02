import type { PrincipalId } from '@shared/api/group-types.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import type { RoomShare } from '@shared/api/room-move-lists/room-shares.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';

import { hasOwnRoomReport } from '../has-own-room-report.ts';
import { computeRoomMatchReport } from './resolve-room-match-change.ts';
import {
    isRoomMatchConnected,
    isRoomMatchOpening,
    resolveRoomMatchListId,
    resolveRoomMatchSeat,
    resolveRoomShareVersion,
    type RoomMatchRules,
    type RoomMatchState,
    type StartedRoomMatch
} from './room-match-state.ts';
import { mayPlayRoomMatchAgain, mayStartRoomMatch } from './room-match-wishes.ts';

export interface RoomMatchView {
    readonly status: RoomMatchView.Status;
    /** False while this page cannot hear of new moves. What it showed stays, and it comes back by itself. */
    readonly isConnected: boolean;
    /** False until this page has read the list once, so it has no match to show yet. */
    readonly hasRead: boolean;
    /** Why the list cannot be read, in words for the player; null while it can, or while no reason is known. */
    readonly error: string | null;
    /** False while the room lacks a player. This player's own moves still count. */
    readonly isFull: boolean;
    /**
     * The room's present players, in the order in which a start seats them; empty until the page knows its room. Through an
     * outage they stay as the page last knew them.
     */
    readonly presentPlayerIds: readonly PrincipalId[];
    /** Whether this page's own member only watches the room; null until the page knows its room. */
    readonly isWatching: boolean | null;
    /** Whether this player may start the match now. Always false for a match that opens by itself. */
    readonly canStart: boolean;
    /**
     * Whether a move of this player goes out at once: the match goes on, the page is connected, the player has a seat and no
     * earlier move, deal or pass is on its way. Whose turn it is only the app's rules know.
     */
    readonly canPlay: boolean;
    /**
     * Whether `playAgain` asks for the next match now: this one is over and has a report, or none of its players is
     * present any more. Always false in an event's court and for a spectator.
     */
    readonly canPlayAgain: boolean;
    /**
     * The match's start and who plays, fixed when it started; null before. After `playAgain` the finished match's until
     * the next one opens.
     */
    readonly list: StartedRoomMatch | null;
    /** This player's seat, counted from one; null before the match starts and for everyone without a seat. */
    readonly seat: number | null;
    readonly moves: readonly RoomMoveList.Move[];
    /** This player's move, deal or pass until the list shows it. `unanswered` is sent again by itself. */
    readonly ownMove: 'sending' | 'unanswered' | null;
    /**
     * Why this player's last move or start does not count, until the next one or until the match starts.
     * `number-conflict`: another move came first, by any player, this one's other page included. `players-missing`:
     * somebody left just before the start.
     */
    readonly refusal: RoomMoveListChange.Refusal | null;
    /**
     * What this player's seat holds of the deal in play, as it is after the moves shown. Null while this page reads it,
     * without a seat, and without such a deal.
     */
    readonly share: RoomShare | null;
}

export namespace RoomMatchView {
    export type Status =
        /** The room is not full, or has fewer players than a start needs. */
        | 'waiting-for-players'
        /** Enough players are present, and one of them has to start the match. */
        | 'waiting-for-start'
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
    const { isFull, presentPlayerIds, isWatching, hasRead, error, list, moves, ownChange, refusal, held } = state;
    const { matchId } = rules;
    const status = computeStatus(state, rules);
    const isConnected = isRoomMatchConnected(state);
    const seat = resolveRoomMatchSeat(state);
    const shareVersion = resolveRoomShareVersion(state, rules);
    return {
        status,
        isConnected,
        hasRead,
        error,
        isFull,
        presentPlayerIds,
        isWatching,
        canStart: status === 'waiting-for-start' && mayStartRoomMatch(state),
        canPlay: status === 'playing' && isConnected && seat !== null && ownChange === null,
        canPlayAgain: mayPlayRoomMatchAgain(state, rules),
        list: list !== null && (matchId === null || matchId === list.listId) ? toStartedRoomMatch(list) : null,
        seat,
        moves,
        ownMove: ownChange && (ownChange.isUnanswered ? 'unanswered' : 'sending'),
        refusal,
        share: shareVersion !== null && jsonEquals(held?.version, shareVersion) ? held!.share : null
    };
}

/** Without what moves and reports change, so that it stays equal while the match goes on. */
function toStartedRoomMatch({ listId, openedAtEpochMs, seats }: RoomMoveList): StartedRoomMatch {
    return { listId, openedAtEpochMs, seats };
}

function computeStatus(state: RoomMatchState, rules: RoomMatchRules): RoomMatchView.Status {
    const { list, hasEnoughPlayers } = state;
    if (list?.listId !== resolveRoomMatchListId(state, rules)) {
        if (isRoomMatchOpening(state, rules)) {
            return 'opening';
        }
        return hasEnoughPlayers ? 'waiting-for-start' : 'waiting-for-players';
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
