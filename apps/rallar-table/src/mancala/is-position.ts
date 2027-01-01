import { isApiJsonObject } from '../../../../packages/shared/api/api-json-value.ts';

import { matchesOutcome } from '../online/matches-outcome.ts';
import {
    mancala,
    pits,
    type Position
} from './mancala.ts';

export function isAction(value: unknown): value is number {
    return typeof value === 'number' && pits.includes(value);
}

export function toMancalaAction(move: string, before: Position) {
    return pits.find((index) => mancala.describe(index, before) === move);
}

export function isPosition(value: unknown, history: readonly string[]): value is Position {
    if (!isApiJsonObject(value)) {
        return false;
    }
    const { board } = value;
    let expected = mancala.initial();
    if (!Array.isArray(board) || board.length !== expected.board.length) {
        return false;
    }
    for (const move of history) {
        const pit = toMancalaAction(move, expected);
        if (pit === undefined) {
            return false;
        }
        const next = mancala.apply(expected, pit).right;
        if (!next) {
            return false;
        }
        expected = next;
    }
    return value.side === expected.side && expected.board.every((count, index) => board[index] === count) &&
        matchesOutcome(value.result, expected.result);
}
