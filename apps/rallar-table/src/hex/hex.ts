import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { hexGame } from '../games.ts';
import type {
    Outcome,
    Seat,
    TableRules,
    TurnState
} from '../table-match.ts';
import { computeConnection, size } from './compute-connection.ts';

export { size };
export const colours = ['Red', 'Blue'] as const;
export type Action = number | 'swap';
export interface Position extends TurnState {
    readonly board: readonly (Seat | null)[];
    readonly last?: number;
}

export const hex: TableRules<Position, Action> = {
    ...hexGame,
    initial() {
        return { side: 0, board: Array<Seat | null>(size * size).fill(null) };
    },
    apply(position, action) {
        if (position.result) {
            return Either.ofLeft('The game has ended.');
        }
        if (action === 'swap') {
            if (!isSwapAvailable(position)) {
                return Either.ofLeft('Only Blue may swap the opening move.');
            }
            const board = position.board.slice();
            const opening = board.indexOf(0);
            const last = transpose(opening);
            board[opening] = null;
            board[last] = 1;
            return Either.ofRight({ board, side: 0, last });
        }
        if (!Number.isInteger(action) || position.board[action] !== null) {
            return Either.ofLeft('Choose an empty cell.');
        }
        const board = position.board.slice();
        board[action] = position.side;
        const next: Position = { board, side: position.side === 0 ? 1 : 0, last: action };
        const result = computeOutcome(next);
        return Either.ofRight(result ? { ...next, result } : next);
    },
    describe(action, before) {
        if (action !== 'swap') {
            return coordinate(action);
        }
        const opening = before.board.indexOf(0);
        return 'Swap ' + coordinate(opening) + ' → ' + coordinate(transpose(opening));
    }
};

export function coordinate(index: number): string {
    return 'ABCDEFGHIJK'[index % size] + (Math.floor(index / size) + 1);
}

export function transpose(index: number): number {
    return (index % size) * size + Math.floor(index / size);
}

export function isSwapAvailable({ board, side, result }: Position): boolean {
    return !result && side === 1 && board.includes(0) && board.filter((stone) => stone !== null).length === 1;
}

export function winningPath({ board, side }: Position): readonly number[] {
    return computeConnection(board, side === 0 ? 1 : 0, 0).path;
}

function computeOutcome(position: Position): Outcome | undefined {
    const path = winningPath(position);
    if (!path.length) {
        return undefined;
    }
    const winner = position.side === 0 ? 1 : 0;
    return { winner, reason: winner === 0 ? 'Red connected top to bottom' : 'Blue connected left to right' };
}
