import { expect } from 'vitest';

import type { Difficulty } from '../src/computer-match.tsx';
import type { Seat } from '../src/table-match.ts';

interface PairedGames {
    readonly pairs: number;
    play(seed: number, levels: readonly [Difficulty, Difficulty]): Seat | 'draw';
}

export function compareSeats(stronger: Difficulty, weaker: Difficulty, games: PairedGames) {
    let margin = 0;
    for (let seed = 1; seed <= games.pairs; seed++) {
        for (const seat of [0, 1] as const) {
            const winner = games.play(seed, seat === 0 ? [stronger, weaker] : [weaker, stronger]);
            if (winner !== 'draw') {
                margin += winner === seat ? 1 : -1;
            }
        }
    }
    expect(margin).toBeGreaterThan(0);
}
