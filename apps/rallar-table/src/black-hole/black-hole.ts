import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { serverGames } from '../../public-description.ts';
import type { PartyGame } from '../party/party-game.ts';
import type { TableRules, TurnState } from '../table-match.ts';

export interface Position extends TurnState {
    // Positive stones belong to Red, negative to Blue. Zero marks a free cell.
    readonly board: readonly number[];
    readonly next: number;
    readonly last: number | undefined;
}

export const colours = ['Red', 'Blue'] as const;
export const rows = Array.from(
    { length: 6 },
    (_, row) => Array.from({ length: row + 1 }, (_, column) => (row * (row + 1)) / 2 + column)
);
export const labels = rows.flatMap((row, index) => row.map((_, column) => 'ABCDEF'[index] + (column + 1)));
export const neighbours = rows.flatMap((row, index) =>
    row.map((_, column) =>
        [
            rows[index - 1]?.[column - 1],
            rows[index - 1]?.[column],
            row[column - 1],
            row[column + 1],
            rows[index + 1]?.[column],
            rows[index + 1]?.[column + 1]
        ].filter((cell) => cell !== undefined)
    )
);

const rules: TableRules<Position, number> = {
    ...serverGames.blackHole,
    initial() {
        return { board: labels.map(() => 0), side: 0, next: 1, last: undefined };
    },
    apply({ board, side, next, result }, cell) {
        if (result || !Number.isInteger(cell) || board[cell] !== 0) {
            return Either.ofLeft('Choose an empty cell.');
        }
        const placed = board.with(cell, side === 0 ? next : -next);
        if (side === 1 && next === 10) {
            const hole = placed.indexOf(0);
            const [red, blue] = computeSums(placed, hole);
            const totals = labels[hole] + ' · Red ' + red + ' · Blue ' + blue;
            return Either.ofRight({
                board: placed,
                side,
                next,
                last: cell,
                result: {
                    winner: red === blue ? 'draw' : red < blue ? 0 : 1,
                    reason: totals + (red === blue ? '. Equal sums.' : '. Lower sum wins.')
                }
            });
        }
        return Either.ofRight({ board: placed, side: side === 0 ? 1 : 0, next: next + side, last: cell });
    },
    describe(cell, { side, next }) {
        return colours[side] + ' ' + next + ' · ' + labels[cell];
    }
};

export const blackHole: PartyGame<Position, number, Position> = {
    ...serverGames.blackHole,
    colours: () => colours,
    rules: () => rules,
    view: (position) => position,
    isAction(value): value is number {
        return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < labels.length;
    }
};

export function computeSums(board: readonly number[], hole: number): readonly [number, number] {
    let red = 0;
    let blue = 0;
    for (const cell of neighbours[hole]) {
        if (board[cell] > 0) {
            red += board[cell];
        }
        else {
            blue -= board[cell];
        }
    }
    return [red, blue];
}
