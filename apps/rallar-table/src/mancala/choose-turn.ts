import type { Difficulty } from '../computer-match.tsx';
import { searchTurn } from '../search-turn.ts';
import type { Seat } from '../table-match.ts';
import { legalTurns, mancala, stores, type Position } from './mancala.ts';

const strategy = { legalTurns, apply: mancala.apply, evaluate, mediumNodes: 600, hardNodes: 6000 };

export function chooseTurn(position: Position, level: Difficulty, random: number): number | undefined {
    return searchTurn({ position, level, random, strategy });
}

function evaluate({ board, result, side }: Position, seat: Seat): number {
    const difference = board[stores[seat]] - board[stores[1 - seat]];
    if (result) {
        return Math.sign(difference) * 10000 + difference;
    }
    return difference + (side === seat ? .5 : -.5);
}
