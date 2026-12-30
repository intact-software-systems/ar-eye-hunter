import type { Difficulty } from '../computer-match.tsx';
import {
    canPlace,
    placeTile,
    type Position
} from './harbor-tiles.ts';
import { placements, type Placement } from './placements.ts';

const unique = [...new Map(placements.map((move) => [move.cells.toSorted((a, b) => a - b).join(','), move])).values()];

export function chooseTurn(position: Position, level: Difficulty, random: number) {
    if (position.result) {
        return;
    }
    const moves = unique.filter((move) => canPlace(position, position.side, move));
    if (level === 'Easy') {
        return moves[Math.floor(random * moves.length)]?.action;
    }
    let high = -Infinity;
    let best: Placement[] = [];
    for (const move of moves) {
        const score = computeValue(position, move, level);
        if (score > high) {
            high = score;
            best = [move];
        }
        else if (score === high) {
            best.push(move);
        }
    }
    return best[Math.floor(random * best.length)]?.action;
}

function computeValue(position: Position, move: Placement, level: Exclude<Difficulty, 'Easy'>) {
    const bonus = move.points - move.cells.length;
    switch (level) {
        case 'Beginner':
            return -move.points;
        case 'Medium':
            return move.cells.length;
        case 'Hard':
            return bonus;
        case 'Expert': {
            const next = placeTile(position, move);
            const value = 2 * bonus + (computeProspects(next, position.side) ?? 0);
            const count = position.scores.length;
            for (let step = 1; step < count; step++) {
                const reply = computeProspects(next, (position.side + step) % count);
                if (reply !== undefined) {
                    return value - reply;
                }
            }
            return value;
        }
    }
}

function computeProspects(position: Position, seat: number) {
    let options = 0;
    let best = 0;
    for (const move of unique) {
        if (canPlace(position, seat, move)) {
            options++;
            best = Math.max(best, move.points - move.cells.length);
        }
    }
    return options === 0 ? undefined : best + Math.log2(1 + options);
}
