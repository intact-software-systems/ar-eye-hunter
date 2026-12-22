import type { Difficulty } from '../computer-match.tsx';
import { searchTurn } from '../search-turn.ts';
import type { Seat } from '../table-match.ts';
import {
    counts,
    isFrontier,
    legalMoves,
    reversi,
    type Position
} from './reversi.ts';

const strategy = { legalTurns: legalMoves, apply: reversi.apply, evaluate, mediumNodes: 500, hardNodes: 3500 };
const corners = ['a1', 'a8', 'h1', 'h8'];

export function chooseTurn(position: Position, level: Difficulty, random: number): string | undefined {
    return searchTurn({ position, level, random, strategy });
}

function evaluate(position: Position, side: Seat): number {
    const opponent = side === 0 ? 1 : 0;
    if (position.result) {
        const score = counts(position);
        const difference = score[side] - score[opponent];
        return Math.sign(difference) * 10000 + difference;
    }
    let advantage = 0;
    for (const [square, disc] of Object.entries(position.board)) {
        const weight = corners.includes(square) ? 500 : isFrontier(position, square) ? -2 : 1;
        advantage += disc === side ? weight : -weight;
    }
    const mobility = legalMoves({ ...position, side }).length - legalMoves({ ...position, side: opponent }).length;
    return advantage + mobility * 8;
}
