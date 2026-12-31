import type { Difficulty } from '../computer-match.tsx';
import { computeArrival, summit, type Action, type Position } from './sugoroku.ts';

// River always advances. A Ridge detour can return to the same stop, so prefer
// the advancing River in that case.
const turns = computeExpectedTurns();

export function chooseTurn(position: Position, level: Difficulty, random: number): Action | undefined {
    if (position.result) {
        return;
    }
    if (!position.choosing) {
        return 'roll';
    }
    if (level === 'Easy') {
        return random < 0.5 ? 'river' : 'ridge';
    }
    const start = position.stops[position.side];
    const river = computeArrival(start, position.die, 'river');
    const ridge = computeArrival(start, position.die, 'ridge');
    switch (level) {
        case 'Beginner':
            return ridge.stop < river.stop || ridge.rest ? 'ridge' : 'river';
        case 'Medium':
            return ridge.landing > river.stop ? 'ridge' : 'river';
        case 'Hard':
            return ridge.stop > river.stop ? 'ridge' : 'river';
        case 'Expert':
            return turns[ridge.stop] + Number(ridge.rest) < turns[river.stop] ? 'ridge' : 'river';
    }
}

function computeExpectedTurns() {
    const turns = new Float64Array(summit + 1);
    for (let start = summit - 1; start >= 0; start--) {
        let total = 6;
        for (let die = 1; die <= 6; die++) {
            const river = computeArrival(start, die, 'river');
            const ridge = computeArrival(start, die, 'ridge');
            total += ridge.stop === start
                ? turns[river.stop]
                : Math.min(turns[river.stop], turns[ridge.stop] + Number(ridge.rest));
        }
        turns[start] = total / 6;
    }
    return turns;
}
