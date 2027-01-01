import { isApiJsonObject } from '../../../../packages/shared/api/api-json-value.ts';

import { matchesOutcome } from '../online/matches-outcome.ts';
import {
    hnefatafl,
    squares,
    type Action,
    type Position
} from './hnefatafl.ts';

export function isAction(value: unknown): value is Action {
    return isApiJsonObject(value) && isSquare(value.from) && isSquare(value.to) && value.from !== value.to;
}

function isSquare(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < squares.length;
}

export function toHnefataflAction(move: string, before: Position): Action | undefined {
    const [from, to] = move.split('–');
    const action = { from: squares.indexOf(from), to: squares.indexOf(to) };
    return move === hnefatafl.describe(action, before) ? action : undefined;
}

export function isPosition(value: unknown, history: readonly string[]): value is Position {
    if (!isApiJsonObject(value)) {
        return false;
    }
    const { board, side, prior, result } = value;
    if (
        !Array.isArray(board) || board.length !== squares.length || !Array.isArray(prior) ||
        prior.length > history.length
    ) {
        return false;
    }
    let expected = hnefatafl.initial();
    for (const text of history) {
        const action = toHnefataflAction(text, expected);
        if (!action) {
            return false;
        }
        const next = hnefatafl.apply(expected, action).right;
        if (!next) {
            return false;
        }
        expected = next;
    }
    if (side !== expected.side || expected.board.some((piece, index) => piece !== board[index])) {
        return false;
    }
    if (prior.length !== expected.prior.length || expected.prior.some((key, index) => prior[index] !== key)) {
        return false;
    }
    return matchesOutcome(result, expected.result);
}
