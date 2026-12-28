import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { reversiGame } from '../games.ts';
import type {
    Outcome,
    Seat,
    TableRules,
    TurnState
} from '../table-match.ts';

export interface Position extends TurnState {
    readonly board: Readonly<Partial<Record<string, Seat>>>;
    readonly passed?: Seat;
}

export const colours = ['Black', 'White'] as const;
export const squares: readonly string[] = Array.from(
    { length: 64 },
    (_, index) => 'abcdefgh'[index % 8] + (1 + Math.floor(index / 8))
);
export const reversi: TableRules<Position, string> = {
    ...reversiGame,
    initial() {
        return { side: 0, board: { e4: 0, d5: 0, d4: 1, e5: 1 } };
    },
    apply(position, square) {
        const captured = flips(position, square);
        if (!captured.length) {
            return Either.ofLeft('Choose an empty square that brackets an opposing disc.');
        }
        const { side } = position;
        const board = { ...position.board, [square]: side };
        for (const target of captured) {
            board[target] = side;
        }
        const next: Position = { side: side === 0 ? 1 : 0, board };
        if (hasMove(next)) {
            return Either.ofRight(next);
        }
        if (hasMove({ side, board })) {
            return Either.ofRight({ side, board, passed: next.side });
        }
        return Either.ofRight({ ...next, result: computeOutcome(next) });
    },
    describe(square) {
        return square;
    }
};

const rays = new Map(squares.map((square, index) => [square, computeRays(index)]));

export function legalMoves(position: Position): readonly string[] {
    return squares.filter((square) => flips(position, square).length > 0);
}

export function hasMove(position: Position): boolean {
    return squares.some((square) => flips(position, square).length > 0);
}

export function flips({ side, board, result }: Position, square: string): readonly string[] {
    if (result || board[square] !== undefined) {
        return [];
    }
    const captured: string[] = [];
    for (const ray of rays.get(square) ?? []) {
        const start = captured.length;
        let closed = false;
        for (const target of ray) {
            const piece = board[target];
            if (piece === side || piece === undefined) {
                closed = piece === side;
                break;
            }
            captured.push(target);
        }
        if (!closed) {
            captured.length = start;
        }
    }
    return captured;
}

export function counts({ board }: Position): readonly [number, number] {
    const discs = Object.values(board);
    const black = discs.filter((piece) => piece === 0).length;
    return [black, discs.length - black];
}

export function computeOutcome(position: Position): Outcome {
    const [black, white] = counts(position);
    return {
        winner: black === white ? 'draw' : black > white ? 0 : 1,
        reason: 'Black ' + black + ' – ' + white + ' White'
    };
}

export function isFrontier({ board }: Position, square: string): boolean {
    return rays.get(square)?.some((ray) => board[ray[0]] === undefined) ?? false;
}

function computeRays(index: number): string[][] {
    const lines: string[][] = [];
    for (const dx of [-1, 0, 1]) {
        for (const dy of [-1, 0, 1]) {
            if (dx === 0 && dy === 0) {
                continue;
            }
            const line: string[] = [];
            let x = index % 8 + dx;
            let y = Math.floor(index / 8) + dy;
            while (x >= 0 && x < 8 && y >= 0 && y < 8) {
                line.push(squares[y * 8 + x]);
                x += dx;
                y += dy;
            }
            if (line.length) {
                lines.push(line);
            }
        }
    }
    return lines;
}
