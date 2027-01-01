import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import { createMatch, playTurn, resign, type Match } from '../table-match.ts';
import { checkers, type Position } from './checkers.ts';
import { isPath } from './is-position.ts';

/** What a seated player adds to the court's move list. Seat one plays Red. */
export type CheckersCourtMove = { readonly path: readonly string[]; } | { readonly resign: true; };

/** The list takes any value, so each page skips what the rules do not allow, and all pages get the same match. */
export function replayCheckersCourt(moves: readonly RoomMoveList.Move[]): Match<Position> {
    return moves.reduce(applyCourtMove, createMatch(checkers, 'court'));
}

/** Each seat's rank in seat order, or null while the match goes on. */
export function computeCheckersRanks(moves: readonly RoomMoveList.Move[]): readonly number[] | null {
    const { result } = replayCheckersCourt(moves);
    return result ? [0, 1].map((seat) => result.winner === 'draw' || result.winner === seat ? 1 : 2) : null;
}

function applyCourtMove(match: Match<Position>, { seat: seatNumber, value }: RoomMoveList.Move): Match<Position> {
    const seat = seatNumber - 1;
    if (!isApiJsonObject(value)) {
        return match;
    }
    if (hasExactKeys(value, ['resign']) && value.resign === true) {
        return resign(match, seat);
    }
    return hasExactKeys(value, ['path']) && isPath(value.path)
        ? playTurn(checkers, match, { id: match.id, revision: match.revision, seat, action: value.path })
        : match;
}
