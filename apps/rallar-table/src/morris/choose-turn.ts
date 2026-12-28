import type { Difficulty } from '../computer-match.tsx';
import {
    legalTurns,
    lines,
    playLegalTurn,
    type Action,
    type Position
} from './morris.ts';

export function chooseTurn(position: Position, level: Difficulty, random: number): Action | undefined {
    const turns = legalTurns(position);
    if (level === 'Easy' || turns.length <= 1) {
        return turns[Math.floor(random * turns.length)];
    }

    // Flying can give both players over fifty choices per turn.
    const replies = level === 'Medium' ? 0 : turns.length > 24 ? 1 : 2;
    let best = -Infinity;
    let chosen = turns[0];
    for (const turn of turns) {
        const score = -negamax(playLegalTurn(position, turn), replies, -best);
        if (score > best) {
            best = score;
            chosen = turn;
        }
    }
    return chosen;
}

function negamax(position: Position, depth: number, beta: number): number {
    if (position.result) {
        return position.result.winner === 'draw' ? 0 : -10000 - depth;
    }
    if (depth === 0) {
        return evaluate(position);
    }
    let best = -Infinity;
    for (const turn of legalTurns(position)) {
        const score = -negamax(playLegalTurn(position, turn), depth - 1, -best);
        best = Math.max(best, score);
        if (best >= beta) {
            break;
        }
    }
    return best;
}

function evaluate({ board, reserves, side }: Position): number {
    let advantage = reserves[0] - reserves[1];
    for (const piece of board) {
        if (piece !== null) {
            advantage += piece === 0 ? 1 : -1;
        }
    }
    let score = advantage * 100;
    for (const line of lines) {
        let ivory = 0;
        let onyx = 0;
        for (const point of line) {
            ivory += Number(board[point] === 0);
            onyx += Number(board[point] === 1);
        }
        if (onyx === 0) {
            score += ivory === 2 ? 12 : ivory;
        }
        if (ivory === 0) {
            score -= onyx === 2 ? 12 : onyx;
        }
    }
    return side === 0 ? score : -score;
}
