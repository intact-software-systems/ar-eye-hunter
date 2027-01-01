import { Chess } from '@weshell/xiangqi.js';

import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { xiangqiGame } from '../games.ts';
import type {
    TableRules,
    TurnState
} from '../table-match.ts';
import {
    computeAdjudication,
    createAdjudication,
    resolveOutcome,
    type Adjudication
} from './adjudication.ts';

export interface Position extends TurnState {
    readonly fen: string;
    readonly checked: boolean;
    readonly adjudication: Adjudication;
}

export const colours = ['Red', 'Black'] as const;

export const xiangqi: TableRules<Position, string> = {
    ...xiangqiGame,
    initial: () => toPosition(new Chess()),
    apply(position, action) {
        if (position.result) {
            return Either.ofLeft('The game has ended.');
        }
        const game = toGame(position);
        if (!game.moves().includes(action)) {
            return Either.ofLeft('Choose a legal move.');
        }
        const move = game.move({ from: action.slice(0, 2), to: action.slice(2) });
        return Either.ofRight(toPosition(game, computeAdjudication(position.adjudication, game, move)));
    },
    describe: (action) => action
};

export function legalMoves(position: Position): readonly string[] {
    return position.result ? [] : toGame(position).moves();
}

export function toGame(position: Position): Chess {
    return new Chess(position.fen);
}

export function toPosition(game: Chess, adjudication = createAdjudication(game)): Position {
    const side = game.turn() === 'w' ? 0 : 1;
    const checked = game.isCheck();
    const position: Position = { side, checked, fen: game.fen(), adjudication };
    if (game.isCheckmate()) {
        return { ...position, result: { winner: side === 0 ? 1 : 0, reason: checked ? 'Checkmate' : 'Stalemate' } };
    }
    const result = resolveOutcome(adjudication, side);
    return result ? { ...position, result } : position;
}
