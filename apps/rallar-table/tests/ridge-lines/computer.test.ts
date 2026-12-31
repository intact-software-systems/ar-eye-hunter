import { expect, it } from 'vitest';
import { createSeededRandom } from '../../../../packages/shared/random/create-seeded-random.ts';

import type { Difficulty } from '../../src/computer-match.tsx';
import { chooseTurn } from '../../src/ridge-lines/choose-turn.ts';
import { ridgeLines } from '../../src/ridge-lines/ridge-lines.ts';

function play(count: number, seed: number, levels: readonly Difficulty[]) {
    const rules = ridgeLines.rules(count);
    let position = rules.initial();
    const random = createSeededRandom(seed);
    for (let turn = 0; turn < count * 8; turn++) {
        const action = chooseTurn(position, levels[position.side], random());
        const next = action === undefined ? undefined : rules.apply(position, action).right;
        if (!next) {
            throw new Error('Missing legal order for seat ' + position.side + ' on turn ' + turn);
        }
        position = next;
    }
    expect(position.result).toBeDefined();
    expect(chooseTurn(position, 'Expert', 0)).toBeUndefined();
    return position.result!.winner;
}

it('completes all eight rounds at every seat count and level', () => {
    for (const count of [2, 3, 4]) {
        for (const level of ['Beginner', 'Easy', 'Medium', 'Hard', 'Expert'] as const) {
            play(count, 17, Array(count).fill(level));
        }
    }
});

it('takes the final ridge when only a two-supply capture wins', () => {
    const rules = ridgeLines.rules(2);
    const side = 0;
    const start = rules.initial();
    const board = start.board.with(4, { owner: 0, strength: 2 }).with(5, { owner: 1, strength: 2 }).with(8, { owner: 1, strength: 1 });
    const position = { ...start, board, side, round: 8 };
    expect(chooseTurn(position, 'Expert', 0.2)).toBe(19);
});

it.each([['Easy', 'Beginner'], ['Medium', 'Easy'], ['Hard', 'Medium'], ['Expert', 'Hard']] as const)(
    '%s beats %s more often than it loses in paired trials from each camp',
    (stronger, weaker) => {
        for (const side of [0, 1]) {
            let margin = 0;
            for (let seed = 1; seed <= 40; seed++) {
                const winner = play(2, seed, side === 0 ? [stronger, weaker] : [weaker, stronger]);
                if (winner !== 'draw') {
                    margin += winner === side ? 1 : -1;
                }
            }
            expect(margin).toBeGreaterThan(0);
        }
    },
    30000
);
