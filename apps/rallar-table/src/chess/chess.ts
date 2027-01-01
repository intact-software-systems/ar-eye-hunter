import { Chess, type Move } from 'chess.js';

import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { chessGame } from '../games.ts';
import type {
    Outcome,
    TableRules,
    TurnState
} from '../table-match.ts';

export interface Position extends TurnState {
    readonly fen: string;
    readonly repetitions: readonly string[];
}
export const colours = ['White', 'Black'] as const;
export const chess: TableRules<Position, string> = {
    ...chessGame,
    initial: () => toPosition(new Chess(), []),
    apply(position, action) {
        const move = legalMoves(position).find((candidate) => candidate.san === action);
        return move ? Either.ofRight(afterMove(position, move)) : Either.ofLeft('Choose a legal move.');
    },
    describe: (action) => action
};

export function legalMoves(position: Position): readonly Move[] {
    return position.result ? [] : new Chess(position.fen).moves({ verbose: true });
}

export function afterMove(position: Position, move: Move): Position {
    return toPosition(new Chess(move.after), position.repetitions);
}

export function toPosition(game: Chess, previous: readonly string[]): Position {
    const fen = game.fen();
    const key = fen.split(' ').slice(0, 4).join(' ');
    // Pawn moves and captures make every earlier position unreachable.
    const repetitions = fen.split(' ')[4] === '0' ? [key] : [...previous, key];
    const side = game.turn() === 'w' ? 0 : 1;
    const result = computeOutcome(game, repetitions);
    return result ? { fen, repetitions, side, result } : { fen, repetitions, side };
}

function computeOutcome(game: Chess, repetitions: readonly string[]): Outcome | undefined {
    if (game.isCheckmate()) {
        return { winner: game.turn() === 'w' ? 1 : 0, reason: 'Checkmate' };
    }
    if (game.isStalemate()) {
        return { winner: 'draw', reason: 'Stalemate' };
    }
    if (game.isInsufficientMaterial()) {
        return { winner: 'draw', reason: 'Insufficient material' };
    }
    if (game.isDrawByFiftyMoves()) {
        return { winner: 'draw', reason: 'Fifty-move rule' };
    }
    if (repetitions.filter((key) => key === repetitions.at(-1)).length >= 3) {
        return { winner: 'draw', reason: 'Threefold repetition' };
    }
}
