import type { Difficulty } from '../computer-match.tsx';
import { searchTurn } from '../search-turn.ts';
import type { Seat } from '../table-match.ts';
import { computeConnection } from './compute-connection.ts';
import {
    hex,
    isSwapAvailable,
    size,
    type Action,
    type Position
} from './hex.ts';

const strategy = { legalTurns, apply: hex.apply, evaluate, mediumNodes: 150, hardNodes: 3000 };
const centre = (size - 1) / 2;
const cells = Array.from({ length: size * size }, (_, cell) => cell)
    .sort((left, right) => distanceToCentre(left) - distanceToCentre(right));

export function chooseTurn(position: Position, level: Difficulty, random: number): Action | undefined {
    return searchTurn({ position, level, random, strategy });
}

function legalTurns(position: Position): readonly Action[] {
    if (position.result) {
        return [];
    }
    const { board, side } = position;
    const opponent = side === 0 ? 1 : 0;
    for (const player of [side, opponent] as const) {
        const connection = computeConnection(board, player, 1);
        const gap = connection.path.find((cell) => board[cell] === null);
        if (gap !== undefined) {
            return [gap];
        }
    }
    const turns: Action[] = cells.filter((cell) => board[cell] === null);
    if (isSwapAvailable(position)) {
        turns.push('swap');
    }
    return turns;
}

function evaluate({ board, result }: Position, side: Seat, depth: number): number {
    if (result) {
        return result.winner === side ? 10000 + depth : -10000 - depth;
    }
    const own = computeConnection(board, side, board.length);
    const rival = computeConnection(board, side === 0 ? 1 : 0, board.length);
    return rival.cost - own.cost;
}

function distanceToCentre(cell: number): number {
    const row = Math.floor(cell / size) - centre;
    const column = cell % size - centre;
    return Math.max(Math.abs(row), Math.abs(column), Math.abs(row + column));
}
