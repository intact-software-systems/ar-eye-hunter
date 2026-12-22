import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import {
    fourInARow,
    height,
    width,
    type Position
} from './four-in-a-row.ts';

export function isAction(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < width;
}

export function isPosition(value: unknown, history: readonly string[]): value is Position {
    if (
        !isApiJsonObject(value) || !Array.isArray(value.columns) || value.columns.length !== width ||
        history.length > width * height
    ) {
        return false;
    }
    let expected = fourInARow.initial();
    for (const move of history) {
        const column = Number(move) - 1;
        if (move !== fourInARow.describe(column)) {
            return false;
        }
        const next = fourInARow.apply(expected, column).right;
        if (!next) {
            return false;
        }
        expected = next;
    }

    if (value.side !== expected.side) {
        return false;
    }
    for (const [index, stack] of expected.columns.entries()) {
        const column = value.columns[index];
        if (
            !Array.isArray(column) || column.length !== stack.length || stack.some((disc, row) => column[row] !== disc)
        ) {
            return false;
        }
    }
    if (!expected.result) {
        return value.result === undefined;
    }
    return isApiJsonObject(value.result) && value.result.winner === expected.result.winner &&
        value.result.reason === expected.result.reason;
}
