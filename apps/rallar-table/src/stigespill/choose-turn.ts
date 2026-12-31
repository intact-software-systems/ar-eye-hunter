import type { Difficulty } from '../computer-match.tsx';
import {
    destination,
    legalPawns,
    roll,
    type Position
} from './stigespill.ts';

const expectedTurns = computeExpectedTurns();

export function chooseTurn(position: Position, level: Difficulty, random: number): number | undefined {
    if (position.result) {
        return;
    }
    if (!position.choosing) {
        return roll;
    }
    const choices = legalPawns(position);
    if (choices.length < 2 || level === 'Easy') {
        return choices[Math.floor(random * choices.length)];
    }
    const pawns = position.pawns[position.side];
    function score(pawn: number) {
        const start = pawns[pawn];
        const end = destination(start + position.die);
        if (level === 'Beginner') {
            return start - end;
        }
        if (level === 'Medium') {
            return end;
        }
        if (level === 'Expert') {
            return -expectedTurns[end][pawns[1 - pawn]];
        }
        return end === 100 ? 100 : end - start;
    }
    return score(1) > score(0) ? 1 : 0;
}

// For each pair of squares average the better legal choice for each possible roll.
// Repeated sweeps account for slides back to earlier squares. No future draws are sampled.
function computeExpectedTurns() {
    const turns = Array.from({ length: 101 }, () => new Float64Array(101));
    const targets = Array.from(
        { length: 101 },
        (_, start) => Array.from({ length: 6 }, (_, face) => destination(start + face + 1))
    );
    for (let sweep = 0; sweep < 100; sweep++) {
        for (let a = 99; a >= 0; a--) {
            for (let b = 100; b >= a; b--) {
                let total = 6;
                let movable = 0;
                for (let face = 0; face < 6; face++) {
                    const first = targets[a][face];
                    const second = targets[b][face];
                    if (first <= 100) {
                        total += second <= 100 ? Math.min(turns[first][b], turns[a][second]) : turns[first][b];
                        movable++;
                    }
                }
                // a <= b, so every face that overshoots a also overshoots b.
                turns[a][b] = total / movable;
                turns[b][a] = turns[a][b];
            }
        }
    }
    return turns;
}
