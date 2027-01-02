import type { Difficulty } from '../computer-match.tsx';
import {
    capture,
    finish,
    lane,
    legalTurns,
    safe,
    track,
    type Position
} from './ludo.ts';

export function chooseTurn(position: Position, level: Difficulty, random: number): number | undefined {
    const turns = legalTurns(position);
    if (turns.length <= 1) {
        return turns[0];
    }
    if (level === 'Easy') {
        return turns[Math.floor(random * turns.length)];
    }
    let best = -Infinity;
    let choice = turns[0];
    for (const pawn of turns) {
        const value = computeScore(position, pawn, level);
        const score = level === 'Beginner' ? -value : value;
        if (score > best) {
            best = score;
            choice = pawn;
        }
    }
    return choice;
}

function computeScore(position: Position, pawn: number, level: Difficulty) {
    const { pawns, side, die } = position;
    const step = pawns[side][pawn];
    if (step < 0) {
        return level === 'Expert' ? 85 : 30;
    }
    const next = step + die;
    if (next === finish) {
        return 100;
    }
    const taken = capture(position, next);
    if (taken) {
        return 95 + pawns[taken.seat][taken.pawn];
    }
    if (level === 'Expert') {
        const riskReduction = computeExposure(position, step) - computeExposure(position, next);
        return next + riskReduction + (safe(next) ? 12 : 0);
    }
    if (level === 'Hard') {
        if (safe(next)) {
            return 35 + next;
        }
        if (next >= lane && step < lane) {
            return 90;
        }
        if (safe(step)) {
            return next - 30;
        }
    }
    return next;
}

function computeExposure({ side, pawns }: Position, step: number) {
    if (step >= lane || safe(step)) {
        return 0;
    }
    const square = track(pawns.length, side, step);
    for (const [seat, row] of pawns.entries()) {
        if (seat === side) {
            continue;
        }
        for (const rival of row) {
            const distance = (square - track(pawns.length, seat, rival) + 52) % 52;
            if (rival >= 0 && rival + distance < lane && distance >= 1 && distance <= 6) {
                return 30 + step;
            }
        }
    }
    return 0;
}
