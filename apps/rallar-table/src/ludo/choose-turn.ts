import type { Difficulty } from '../computer-match.tsx';
import {
    capture,
    finish,
    lane,
    legalTurns,
    safe,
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
        const score = evaluate(position, pawn, level);
        if (score > best) {
            best = score;
            choice = pawn;
        }
    }
    return choice;
}

function evaluate(position: Position, pawn: number, level: Difficulty) {
    const { pawns, side, die } = position;
    const step = pawns[side][pawn];
    if (step < 0) {
        return 30;
    }
    const next = step + die;
    if (next === finish) {
        return 100;
    }
    const taken = capture(position, next);
    if (taken) {
        return 95 + pawns[taken.seat][taken.pawn];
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
