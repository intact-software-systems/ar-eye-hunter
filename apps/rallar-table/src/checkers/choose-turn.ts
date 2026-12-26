import type { Difficulty } from '../computer-match.tsx';
import { searchTurn } from '../search-turn.ts';
import {
    applyTurn,
    legalTurns,
    type Position,
    type Side
} from './checkers.ts';

const strategy = { legalTurns, apply: applyTurn, evaluate, mediumNodes: 1500, hardNodes: 12000 };

export function chooseTurn(position: Position, level: Difficulty, random: number): readonly string[] | undefined {
    return searchTurn({ position, level, random, strategy });
}

function evaluate(position: Position, side: Side, depth: number): number {
    if (position.result) {
        if (position.result.winner === 'draw') {
            return 0;
        }
        return position.result.winner === side ? 10000 + depth : -10000 - depth;
    }
    let redScore = 0;
    for (const piece of Object.values(position.board)) {
        switch (piece) {
            case 'red':
                redScore += 100;
                break;
            case 'redKing':
                redScore += 175;
                break;
            case 'ivory':
                redScore -= 100;
                break;
            case 'ivoryKing':
                redScore -= 175;
                break;
        }
    }
    return side === 0 ? redScore : -redScore;
}
