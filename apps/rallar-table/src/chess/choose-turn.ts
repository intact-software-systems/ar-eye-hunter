import { Chess, type Move } from 'chess.js';

import { Either } from '../../../../packages/shared/resilience/Either.ts';

import type { Difficulty } from '../computer-match.tsx';
import { searchTurn } from '../search-turn.ts';
import type { Seat } from '../table-match.ts';
import {
    afterMove,
    legalMoves,
    type Position
} from './chess.ts';

const values = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
const strategy = {
    legalTurns: (position: Position) => legalMoves(position).toSorted((a, b) => priority(b) - priority(a)),
    apply: (position: Position, move: Move) => Either.ofRight<string, Position>(afterMove(position, move)),
    evaluate,
    mediumNodes: 160,
    hardNodes: 1000
};

export function chooseTurn(position: Position, level: Difficulty, random: number): string | undefined {
    return searchTurn({ position, level, random, strategy })?.san;
}

function priority(move: Move) {
    if (move.san.endsWith('#')) {
        return 100000;
    }
    const capture = move.captured ? 10 * values[move.captured] - values[move.piece] : 0;
    return capture + (move.promotion ? values[move.promotion] : 0);
}

function evaluate(position: Position, seat: Seat, depth: number): number {
    if (position.result) {
        if (position.result.winner === 'draw') {
            return 0;
        }
        return (position.result.winner === seat ? 1 : -1) * (100000 + depth);
    }
    let score = 0;
    for (const piece of new Chess(position.fen).board().flat()) {
        if (!piece) {
            continue;
        }
        const distance = Math.abs(piece.square.charCodeAt(0) - 100.5) + Math.abs(Number(piece.square[1]) - 4.5);
        const centre = piece.type === 'k' ? 0 : 6 - distance;
        score += (piece.color === 'w' ? 1 : -1) * (values[piece.type] + centre);
    }
    return seat === 0 ? score : -score;
}
