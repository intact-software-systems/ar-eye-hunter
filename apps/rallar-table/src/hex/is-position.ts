import { isApiJsonObject } from '../../../../packages/shared/api/api-json-value.ts';

import { matchesOutcome } from '../online/matches-outcome.ts';
import {
    coordinate,
    hex,
    isSwapAvailable,
    size,
    type Action,
    type Position
} from './hex.ts';

const cells = new Map(Array.from({ length: size * size }, (_, cell) => [coordinate(cell), cell]));

export function isAction(value: unknown): value is Action {
    return value === 'swap' ||
        (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < cells.size);
}

export function toHexAction(move: string, before: Position): Action | undefined {
    if (isSwapAvailable(before) && move === hex.describe('swap', before)) {
        return 'swap';
    }
    return cells.get(move);
}

// Replaying the short, public move list also proves the swap window and the first winning turn.
export function isPosition(value: unknown, history: readonly string[]): value is Position {
    if (
        !isApiJsonObject(value) || !Array.isArray(value.board) ||
        value.board.length !== cells.size || history.length > cells.size + 1
    ) {
        return false;
    }
    let expected = hex.initial();
    for (const move of history) {
        const action = toHexAction(move, expected);
        if (action === undefined) {
            return false;
        }
        const next = hex.apply(expected, action).right;
        if (!next) {
            return false;
        }
        expected = next;
    }
    const board = value.board;
    return expected.side === value.side && expected.last === value.last &&
        expected.board.every((stone, cell) => board[cell] === stone) &&
        matchesOutcome(value.result, expected.result);
}
