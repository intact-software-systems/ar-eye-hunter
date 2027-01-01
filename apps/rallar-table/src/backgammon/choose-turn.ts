import type { Difficulty } from '../computer-match.tsx';
import {
    legalTurns,
    playStep,
    type Action,
    type Position
} from './legal-turns.ts';

export function chooseTurn(position: Position, level: Difficulty, random: number): Action | undefined {
    const turns = legalTurns(position);
    if (level === 'Easy' || turns.length <= 1) {
        return turns[Math.min(turns.length - 1, Math.floor(random * turns.length))];
    }
    const racing = level === 'Expert' && !position.bar[0] && !position.bar[1] &&
        position.points.findLastIndex((stack) => stack > 0) < position.points.findIndex((stack) => stack < 0);
    let best = -Infinity;
    let choice: Action | undefined;
    for (const turn of turns) {
        const next = turn.reduce(playStep, position);
        const value = racing ? computeRaceScore(next) : computeScore(next, level);
        const score = level === 'Beginner' ? -value : value;
        if (score > best) {
            best = score;
            choice = turn;
        }
    }
    return choice;
}

function computeRaceScore({ points, side, off }: Position): number {
    let pips = 0;
    for (const [index, stack] of points.entries()) {
        if (side === 0 && stack > 0) {
            pips += stack * (index + 1);
        }
        else if (side === 1 && stack < 0) {
            pips -= stack * (24 - index);
        }
    }
    return off[side] - pips;
}

function computeScore({ points, side, bar, off }: Position, level: Difficulty): number {
    if (off[side] === 15) {
        return 1000;
    }
    const expert = level === 'Expert';
    let score = bar[1 - side] * (expert ? 35 : 25) + off[side] * 8;
    let nearestRival = bar[1 - side] ? 0 : -Infinity;
    for (let distance = 1; distance <= 24; distance++) {
        const stack = side === 0 ? points[distance - 1] : -points[24 - distance];
        if (stack < 0) {
            nearestRival = distance;
            score -= stack * (25 - distance);
        }
        else if (stack === 1) {
            score -= expert && distance - nearestRival <= 6 ? 7 : 2;
        }
        else if (stack > 1) {
            const homePoint = distance <= 6;
            if (expert && homePoint) {
                score += 10;
            }
            else {
                score += level === 'Hard' && homePoint ? 5 : 3;
            }
        }
    }
    return score;
}
