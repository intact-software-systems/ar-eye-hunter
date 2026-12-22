import { Either } from '../../../../packages/shared/resilience/Either.ts';

import type { Seat } from '../table-match.ts';
import type { Position } from './go.ts';

export type Board = readonly (Seat | null)[];
export const size = 9;
export const points = Array.from({ length: size * size }, (_, point) => point);
export const neighbours = points.map((point) =>
    [point - size, point + size, point - 1, point + 1].filter((other) =>
        other >= 0 && other < points.length && Math.abs(other % size - point % size) <= 1
    )
);

interface Group {
    readonly members: ReadonlySet<number>;
    readonly border: ReadonlySet<number>;
    readonly liberties: number;
}

interface Placement {
    readonly board: Board;
    readonly key: string;
    readonly captured: number;
    readonly liberties: number;
}

export function coordinate(point: number) {
    return 'ABCDEFGHJ'[point % size] + (size - Math.floor(point / size));
}

export function toBoardKey(board: Board) {
    return board.map((stone) => stone ?? '.').join('');
}

export function computeGroup(board: Board, point: number): Group {
    const members = new Set([point]);
    const border = new Set<number>();
    for (const member of members) {
        for (const next of neighbours[member]) {
            if (board[next] === board[point]) {
                members.add(next);
            }
            else {
                border.add(next);
            }
        }
    }
    return { members, border, liberties: [...border].filter((next) => board[next] === null).length };
}

export function computePlacement(position: Position, point: number): Either<string, Placement> {
    const { side, history } = position;
    if (position.board[point] !== null) {
        return Either.ofLeft('Choose an empty intersection.');
    }
    const board = position.board.with(point, side);
    let captured = 0;
    for (const next of neighbours[point]) {
        if (board[next] === null || board[next] === side) {
            continue;
        }
        const group = computeGroup(board, next);
        if (!group.liberties) {
            for (const member of group.members) {
                board[member] = null;
                captured++;
            }
        }
    }
    const { liberties } = computeGroup(board, point);
    if (!liberties) {
        return Either.ofLeft('Suicide · your group needs a liberty.');
    }
    const key = toBoardKey(board);
    if (history.includes(key)) {
        return Either.ofLeft('Superko · this repeats a previous board.');
    }
    return Either.ofRight({ board, key, captured, liberties });
}
