import { expect, test } from 'vitest';

import { createSeededRandom } from '../../../../packages/shared/random/create-seeded-random.ts';

import type { Difficulty } from '../../src/computer-match.tsx';
import { chooseTurn } from '../../src/night-market/choose-turn.ts';
import { nightMarket } from '../../src/night-market/night-market.ts';

function runMarket(levels: readonly Difficulty[], seed: number) {
    const rules = nightMarket.rules(levels.length);
    let position = rules.initial();
    const random = createSeededRandom(seed);
    for (let turn = 0; turn < levels.length * 6; turn++) {
        const action = chooseTurn(position, levels[position.side], random());
        const next = action === undefined ? undefined : rules.apply(position, action).right;
        if (!next) {
            throw new Error('No legal trade on turn ' + turn);
        }
        position = next;
    }
    expect(chooseTurn(position, 'Easy', 0)).toBeUndefined();
    return position.result!.winner;
}

test('three and four players finish after the last day even if every stall has sold', () => {
    runMarket(['Easy', 'Hard', 'Medium'], 5);
    runMarket(['Beginner', 'Medium', 'Expert', 'Hard'], 10);
});

test('on the last turn Expert chooses the personal bonus over the highest public price', () => {
    const initial = nightMarket.rules(2).initial();
    const position = { ...initial, day: 6, investors: [[], [0], []] };
    expect(chooseTurn(position, 'Expert', 0)).toBe(2);
});

test.each([['Easy', 'Beginner'], ['Medium', 'Easy'], ['Hard', 'Medium'], ['Expert', 'Hard']] as const)(
    '%s outscores %s in paired games with alternating starts',
    (stronger, weaker) => {
        let margin = 0;
        for (const seat of [0, 1]) {
            for (let seed = 1; seed <= 10; seed++) {
                const winner = runMarket(seat === 0 ? [stronger, weaker] : [weaker, stronger], seed);
                if (winner !== 'draw') {
                    margin += winner === seat ? 1 : -1;
                }
            }
        }
        expect(margin).toBeGreaterThan(0);
    }
);
