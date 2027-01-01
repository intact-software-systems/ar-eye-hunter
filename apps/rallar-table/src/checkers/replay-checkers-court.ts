import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import { createMatch, type Match } from '../table-match.ts';
import { applyCheckersMove } from './checkers-move.ts';
import { checkers, type Position } from './checkers.ts';

/** The list takes any value, so each page skips what the rules do not allow, and all pages get the same match. */
export function replayCheckersCourt(moves: readonly RoomMoveList.Move[]): Match<Position> {
    return moves.reduce(
        (match, { seat, value }) => applyCheckersMove(match, seat === 1 ? 0 : 1, value),
        createMatch(checkers, 'court')
    );
}

/** Each seat's rank in seat order, or null while the match goes on. */
export function computeCheckersRanks(moves: readonly RoomMoveList.Move[]): readonly number[] | null {
    const { result } = replayCheckersCourt(moves);
    return result ? [0, 1].map((seat) => result.winner === 'draw' || result.winner === seat ? 1 : 2) : null;
}
