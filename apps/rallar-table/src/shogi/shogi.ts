import * as Shogi from 'tsshogi';

import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { shogiGame } from '../games.ts';
import type {
    Outcome,
    Seat,
    TableRules,
    TurnState
} from '../table-match.ts';
import { canDeclare, legalTurns } from './legal-turns.ts';

export interface Position extends TurnState {
    readonly sfen: string;
    readonly checked: boolean;
    readonly repetitions: readonly Occurrence[];
}

export const colours = ['Sente', 'Gote'] as const;

export const shogi: TableRules<Position, string> = {
    ...shogiGame,
    initial: () => toPosition(new Shogi.Position()),
    apply(position, action) {
        if (position.result) {
            return Either.ofLeft('The game has ended.');
        }
        const game = toGame(position);
        if (action === 'declare' && canDeclare(game)) {
            return Either.ofRight({ ...position, result: { winner: position.side, reason: 'Entering king' } });
        }
        const move = game.createMoveByUSI(action);
        // tsshogi 2.3.4 accepts K*5e even with an empty hand and ignores trailing notation.
        if (!move || move.from === Shogi.PieceType.KING || move.usi !== action || !game.doMove(move)) {
            return Either.ofLeft('Choose a legal move.');
        }
        return Either.ofRight(toPosition(game, position.repetitions));
    },
    describe: (action) => action
};

interface Occurrence {
    readonly sfen: string;
    readonly checked: boolean;
}

export function legalMoves(position: Position): readonly string[] {
    return position.result
        ? []
        : Array.from(legalTurns(toGame(position)), (turn) => turn === 'declare' ? turn : turn.usi);
}

export function toGame(position: Position): Shogi.Position {
    return Shogi.Position.newBySFEN(position.sfen)!;
}

export function toPosition(game: Shogi.Position, previous: readonly Occurrence[] = []): Position {
    // tsshogi's .sfen fixes the move number at 1, preserving board, hands and turn as the repetition key.
    const sfen = game.sfen;
    const checked = game.checked;
    const side: Seat = game.color === Shogi.Color.BLACK ? 0 : 1;
    const repetitions = [...previous, { sfen, checked }];
    const position = { sfen, checked, side, repetitions };
    if (legalTurns(game).next().done) {
        return {
            ...position,
            result: { winner: side === 0 ? 1 : 0, reason: checked ? 'Checkmate' : 'No legal moves' }
        };
    }
    const result = computeRepetition(position);
    return result ? { ...position, result } : position;
}

function computeRepetition({ repetitions, sfen, side }: Position): Outcome | undefined {
    let count = 1;
    for (let index = repetitions.length - 3; index >= 0; index -= 2) {
        if (repetitions[index].sfen !== sfen) {
            continue;
        }
        count++;
        if (count < 4) {
            continue;
        }
        // Every move of the offender must give check throughout the entire interval.
        const cycle = repetitions.slice(index + 1);
        if (cycle.every((entry, ply) => ply % 2 === 1 || entry.checked)) {
            return { winner: side === 0 ? 1 : 0, reason: 'Perpetual check' };
        }
        if (cycle.every((entry, ply) => ply % 2 === 0 || entry.checked)) {
            return { winner: side, reason: 'Perpetual check' };
        }
        return { winner: 'draw', reason: 'Fourfold repetition' };
    }
}
