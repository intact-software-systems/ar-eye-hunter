import type { ApiJsonObject } from '../../../../packages/shared/api/api-json-value.ts';
import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { hnefataflGame } from '../games.ts';
import type { TableRules, TurnState } from '../table-match.ts';
import { computeCaptures } from './compute-captures.ts';
import { computeOutcome } from './compute-outcome.ts';
import { legalTurns, positionKey } from './movement.ts';

export type Piece = 'attacker' | 'defender' | 'king';
export interface Position extends TurnState {
    readonly board: readonly (Piece | null)[];
    readonly prior: readonly string[];
}
export interface Action extends ApiJsonObject {
    readonly from: number;
    readonly to: number;
}

export const colours = ['Attackers', 'Defenders'] as const;
export const squares = Array.from({ length: 121 }, (_, i) => 'abcdefghijk'[i % 11] + (11 - Math.floor(i / 11)));
export const hnefatafl: TableRules<Position, Action> = {
    ...hnefataflGame,
    initial() {
        const attackers = 'a4 a5 a6 a7 a8 b6 k4 k5 k6 k7 k8 j6 d1 e1 f1 g1 h1 f2 d11 e11 f11 g11 h11 f10'.split(' ');
        const defenders = 'f8 e7 f7 g7 d6 e6 g6 h6 e5 f5 g5 f4'.split(' ');
        return {
            side: 0,
            prior: [],
            board: squares.map((square) =>
                square === 'f6'
                    ? 'king'
                    : attackers.includes(square)
                    ? 'attacker'
                    : defenders.includes(square)
                    ? 'defender'
                    : null
            )
        };
    },
    apply(position, action) {
        if (!legalTurns(position).some((move) => move.from === action.from && move.to === action.to)) {
            return Either.ofLeft('Slide a piece along an open rank or file.');
        }
        return Either.ofRight(playLegalTurn(position, action));
    },
    describe: ({ from, to }) => squares[from] + '–' + squares[to]
};

export function playLegalTurn(position: Position, { from, to }: Action): Position {
    const board = position.board.slice();
    board[to] = board[from];
    board[from] = null;
    const captures = computeCaptures(board, to, position.side);
    for (const square of captures) {
        board[square] = null;
    }
    const prior = captures.size ? [] : [...position.prior, positionKey(position)];
    const next: Position = { side: position.side === 0 ? 1 : 0, board, prior };
    const result = computeOutcome(next, to);
    return result ? { ...next, result } : next;
}
