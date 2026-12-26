import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { fourInARowGame } from '../games.ts';
import type {
    Outcome,
    Seat,
    TableRules,
    TurnState
} from '../table-match.ts';

export interface Position extends TurnState {
    readonly columns: readonly (readonly Seat[])[];
}

export interface Cell {
    readonly column: number;
    readonly row: number;
}

export const colours = ['Red', 'Gold'] as const;
export const width = 7;
export const height = 6;
export const lines = computeLines();

export const fourInARow: TableRules<Position, number> = {
    ...fourInARowGame,
    initial: () => ({ columns: Array.from({ length: width }, () => []), side: 0 }),
    apply(position, column) {
        if (!legalColumns(position).includes(column)) {
            return Either.ofLeft('Choose an open column.');
        }
        const columns = position.columns.with(column, [...position.columns[column], position.side]);
        const next: Position = { columns, side: position.side === 0 ? 1 : 0 };
        const result = computeOutcome(next);
        return Either.ofRight(result ? { ...next, result } : next);
    },
    describe: (column) => String(column + 1)
};

export function legalColumns(position: Position): readonly number[] {
    return position.result ? [] : [3, 2, 4, 1, 5, 0, 6].filter((column) => position.columns[column].length < height);
}

export function winningLine({ columns }: Position): readonly Cell[] {
    return lines.find((line) => {
        const first = line[0];
        const side = columns[first.column][first.row];
        return side !== undefined && line.every((cell) => columns[cell.column][cell.row] === side);
    }) ?? [];
}

function computeOutcome(position: Position): Outcome | undefined {
    const [first] = winningLine(position);
    if (first) {
        return { winner: position.columns[first.column][first.row], reason: 'Four in a row' };
    }
    if (position.columns.every((column) => column.length === height)) {
        return { winner: 'draw', reason: 'Full board' };
    }
}

function computeLines(): readonly (readonly Cell[])[] {
    const result: Cell[][] = [];
    for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
        for (let column = 0; column < width - 3 * dx; column++) {
            for (let row = Math.max(0, -3 * dy); row < height - Math.max(0, 3 * dy); row++) {
                result.push([0, 1, 2, 3].map((i) => ({ column: column + i * dx, row: row + i * dy })));
            }
        }
    }
    return result;
}
