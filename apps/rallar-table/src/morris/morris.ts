import type { ApiJsonObject } from '../../../../packages/shared/api/api-json-value.ts';
import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { morrisGame } from '../games.ts';
import type {
    Seat,
    TableRules,
    TurnState
} from '../table-match.ts';

export interface Position extends TurnState {
    readonly board: readonly (Seat | null)[];
    readonly reserves: readonly [number, number];
    readonly prior: readonly string[];
}

export interface Action extends ApiJsonObject {
    readonly from: number | null;
    readonly to: number;
    readonly remove: number | null;
}

export const colours = ['Ivory', 'Onyx'] as const;

export const points: readonly string[] = [
    'a7',
    'd7',
    'g7',
    'g4',
    'g1',
    'd1',
    'a1',
    'a4',
    'b6',
    'd6',
    'f6',
    'f4',
    'f2',
    'd2',
    'b2',
    'b4',
    'c5',
    'd5',
    'e5',
    'e4',
    'e3',
    'd3',
    'c3',
    'c4'
];

export const morris: TableRules<Position, Action> = {
    ...morrisGame,
    initial() {
        return { side: 0, board: points.map(() => null), reserves: [9, 9], prior: [] };
    },
    apply(position, action) {
        const { from, to, remove } = action;
        if (!legalTurns(position).some((turn) => turn.from === from && turn.to === to && turn.remove === remove)) {
            return Either.ofLeft('Choose a complete legal turn.');
        }
        return Either.ofRight(playLegalTurn(position, action));
    },
    describe({ from, to, remove }) {
        const start = from === null ? '' : points[from] + '–';
        const capture = remove === null ? '' : '×' + points[remove];
        return start + points[to] + capture;
    }
};

export const lines: readonly (readonly number[])[] = [
    [0, 1, 2],
    [2, 3, 4],
    [4, 5, 6],
    [6, 7, 0],
    [8, 9, 10],
    [10, 11, 12],
    [12, 13, 14],
    [14, 15, 8],
    [16, 17, 18],
    [18, 19, 20],
    [20, 21, 22],
    [22, 23, 16],
    [1, 9, 17],
    [3, 11, 19],
    [5, 13, 21],
    [7, 15, 23]
];
const through = points.map((_, i) => lines.filter((line) => line.includes(i)));
const adjacent = through.map((pairs, i) => pairs.flatMap(([a, b, c]) => i === b ? [a, c] : [b]));

export function legalTurns(position: Position): readonly Action[] {
    if (position.result) {
        return [];
    }
    const { board, side, reserves } = position;
    const pieces = board.flatMap((piece, i) => piece === side ? [i] : []);
    const placing = reserves[side] > 0;
    const turns: Action[] = [];
    for (const from of placing ? [null] : pieces) {
        const targets = from === null || pieces.length === 3 ? board.keys() : adjacent[from];
        for (const to of targets) {
            if (board[to] !== null) {
                continue;
            }
            const mill = through[to].some((line) => line.every((i) => i === to || (i !== from && board[i] === side)));
            if (mill) {
                turns.push(...captureTurns(position, from, to));
            }
            else {
                turns.push({ from, to, remove: null });
            }
        }
    }
    return turns;
}

function captureTurns({ board, side }: Position, from: number | null, to: number): Action[] {
    const opponents = board.flatMap((piece, i) => piece !== null && piece !== side ? [i] : []);
    const exposed = opponents.filter((point) => !inMill(board, point));
    return (exposed.length ? exposed : opponents).map((remove) => ({ from, to, remove }));
}

function inMill(board: Position['board'], point: number): boolean {
    return through[point].some((line) => line.every((i) => board[i] === board[point]));
}

export function playLegalTurn(position: Position, { from, to, remove }: Action): Position {
    const board = [...position.board];
    board[to] = position.side;
    const reserves: [number, number] = [...position.reserves];
    if (from === null) {
        reserves[position.side]--;
    }
    else {
        board[from] = null;
    }
    if (remove !== null) {
        board[remove] = null;
    }

    const side = position.side === 0 ? 1 : 0;
    const prior = from === null || remove !== null ? [] : [...position.prior, positionKey(position)];
    const next: Position = { side, board, reserves, prior };
    const remaining = reserves[side] + board.filter((piece) => piece === side).length;
    if (remaining < 3) {
        return { ...next, result: { winner: position.side, reason: 'Fewer than three pieces left.' } };
    }
    if (
        remaining > 3 && !reserves[side] &&
        !board.some((piece, i) => piece === side && adjacent[i].some((j) => board[j] === null))
    ) {
        return { ...next, result: { winner: position.side, reason: 'No legal moves.' } };
    }
    const key = positionKey(next);
    if (prior.filter((previous) => previous === key).length >= 2) {
        return { ...next, result: { winner: 'draw', reason: 'Position repeated three times.' } };
    }
    if (prior.length >= 100) {
        return { ...next, result: { winner: 'draw', reason: '100 turns without a capture.' } };
    }
    return next;
}

function positionKey({ side, board }: Position): string {
    return side + board.map((piece) => piece ?? '-').join('');
}
