import type { Difficulty } from '../computer-match.tsx';
import { legalTurns, playStep, type Action, type Position } from './legal-turns.ts';

export function chooseTurn(position: Position, level: Difficulty, random: number): Action | undefined {
    const turns = legalTurns(position);
    if (level === 'Easy' || turns.length <= 1) {
        return turns[Math.min(turns.length - 1, Math.floor(random * turns.length))];
    }
    let best = -Infinity;
    let choice: Action | undefined;
    for (const turn of turns) {
        const score = evaluate(turn.reduce(playStep, position), level);
        if (score > best) {
            best = score;
            choice = turn;
        }
    }
    return choice;
}

function evaluate({ points, side, bar, off }: Position, level: Difficulty): number {
    if (off[side] === 15) {
        return 1000;
    }
    let score = bar[1 - side] * 25 + off[side] * 8;
    for (const [index, count] of points.entries()) {
        const stack = side === 0 ? count : -count;
        const distance = side === 0 ? index + 1 : 24 - index;
        if (stack < 0) {
            score -= stack * (25 - distance);
        }
        else if (stack === 1) {
            score -= 2;
        }
        else if (stack > 1) {
            score += level === 'Hard' && distance <= 6 ? 5 : 3;
        }
    }
    return score;
}
