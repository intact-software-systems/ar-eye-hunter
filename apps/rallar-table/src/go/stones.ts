import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { goGames, serverGames } from '../../public-description.ts';
import type { Seat } from '../table-match.ts';
import type { Position } from './go.ts';

export type Board = readonly (Seat | null)[];

export interface GoGrid {
    readonly size: number;
    readonly points: readonly number[];
    readonly neighbours: readonly (readonly number[])[];
    coordinate(point: number): string;
}

const grids = goGames.map((game) => createGrid(game.size));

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

function createGrid(size: number): GoGrid {
    const points = Array.from({ length: size * size }, (_, point) => point);
    const neighbours = points.map((point) =>
        [point - size, point + size, point - 1, point + 1].filter((other) =>
            other >= 0 && other < points.length && Math.abs(other % size - point % size) <= 1
        )
    );
    return {
        size,
        points,
        neighbours,
        coordinate(point) {
            return 'ABCDEFGHJKLMNOPQRST'[point % size] + (size - Math.floor(point / size));
        }
    };
}

export function resolveGrid(board: Board): GoGrid {
    const grid = grids.find((candidate) => candidate.points.length === board.length);
    if (!grid) {
        throw new RangeError('Unsupported Go board size');
    }
    return grid;
}

export function toBoardKey(board: Board) {
    if (board.length !== serverGames.go19.size ** 2) {
        return board.map((stone) => stone ?? '.').join('');
    }

    // Four base-three digits fit in one printable ASCII character. Fixed board length
    // makes empty padding on the last group unambiguous, so superko stays exact.
    let key = '';
    for (let point = 0; point < board.length; point += 4) {
        const group = (board[point] ?? 2) * 27 + (board[point + 1] ?? 2) * 9 +
            (board[point + 2] ?? 2) * 3 + (board[point + 3] ?? 2);
        key += String.fromCharCode(35 + group);
    }
    return key;
}

export function computeGroup(board: Board, point: number): Group {
    const { neighbours } = resolveGrid(board);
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
    const { neighbours } = resolveGrid(position.board);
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
