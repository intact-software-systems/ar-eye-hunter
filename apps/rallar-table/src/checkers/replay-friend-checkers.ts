import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import { createMatch, type Match } from '../table-match.ts';
import { applyCheckersMove, type CheckersMove } from './checkers-move.ts';
import { checkers, type Position, type Side } from './checkers.ts';

/** A rematch after a result is an offer; the other player's rematch takes it. */
export type FriendCheckersMove = CheckersMove | { readonly rematch: true; };

/** The game that a friend table plays now. One list holds all games of the table. */
export interface FriendCheckers {
    /** Counts the games of the table from one. */
    readonly game: number;
    readonly match: Match<Position>;
    /** The seat of the list that plays Red in this game. */
    readonly redSeat: number;
    /** The seat of the list that offered another game after the result. */
    readonly rematchFrom: number | null;
}

type PlayedMove = Pick<RoomMoveList.Move, 'seat' | 'value'>;

/** Each page skips what the rules do not allow, and all pages get the same game. */
export function replayFriendCheckers(moves: readonly PlayedMove[]): FriendCheckers {
    return moves.reduce(applyFriendMove, startGame(1, 1));
}

export function toSide({ redSeat }: FriendCheckers, seat: number): Side {
    return seat === redSeat ? 0 : 1;
}

/** The other seat, when its player is the one to go on after this move; also after a result, which both may answer. */
export function resolveAlertSeats(table: FriendCheckers, seat: number, value: FriendCheckersMove): readonly number[] {
    const next = applyFriendMove(table, { seat, value });
    const other = toOtherSeat(seat);
    const isOtherNext = next.match.result
        ? next.rematchFrom !== other
        : next.match.position.side === toSide(next, other);
    return isOtherNext ? [other] : [];
}

function startGame(game: number, redSeat: number): FriendCheckers {
    return { game, match: createMatch(checkers, 'game-' + game), redSeat, rematchFrom: null };
}

function applyFriendMove(table: FriendCheckers, { seat, value }: PlayedMove): FriendCheckers {
    const { game, match, redSeat, rematchFrom } = table;
    if (!isApiJsonObject(value) || !hasExactKeys(value, ['rematch'])) {
        return { ...table, match: applyCheckersMove(match, toSide(table, seat), value) };
    }
    if (value.rematch !== true || !match.result || rematchFrom === seat) {
        return table;
    }
    return rematchFrom === null ? { ...table, rematchFrom: seat } : startGame(game + 1, toOtherSeat(redSeat));
}

function toOtherSeat(seat: number): number {
    return seat === 1 ? 2 : 1;
}
