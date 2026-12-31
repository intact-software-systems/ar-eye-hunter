import { expect, it } from 'vitest';

import { createSeededRandom } from '../../../../packages/shared/random/create-seeded-random.ts';

import type { Difficulty } from '../../src/computer-match.tsx';
import { chooseTurn } from '../../src/lantern-case/choose-turn.ts';
import { computeDeal } from '../../src/lantern-case/evidence.ts';
import { createLanternCase, toView } from '../../src/lantern-case/lantern-case.ts';

function investigate(levels: readonly Difficulty[], seed: number) {
    const random = createSeededRandom(seed);
    const seats = levels.map((_, seat) => seat);
    const rules = createLanternCase(seats, () => computeDeal(random));
    let position = rules.initial();
    for (let turn = 0; turn < 7 * seats.length && !position.result; turn++) {
        const seat = position.side;
        const view = toView(position, seat);
        const action = chooseTurn(view, levels[seat], random());
        if (action === undefined) {
            throw new Error('No conclusion or inspection');
        }
        const next = rules.apply(position, action).right;
        if (!next) {
            throw new Error('Refused investigation');
        }
        position = next;
    }
    if (!position.result) {
        throw new Error('Case did not close after all leads');
    }
    return position;
}

it('reasons from private leads alone and seals early once the clues imply one story', () => {
    for (const count of [2, 3, 4]) {
        const position = investigate(Array(count).fill('Expert'), 19);
        const report = toView(position, null);
        expect(report.correct).toEqual(Array(count).fill(true));
        expect(report.records.every((record) => record.count <= 5)).toBe(true);
        expect(report.result?.winner).toBe('draw');
        expect(chooseTurn(report, 'Expert', 0)).toBeUndefined();
    }
});

it.each([['Easy', 'Beginner'], ['Medium', 'Easy'], ['Hard', 'Medium'], ['Expert', 'Hard']] as const)(
    '%s wins more than %s on the same cases from each seat',
    (stronger, weaker) => {
        for (const side of [0, 1]) {
            let margin = 0;
            for (let seed = 1; seed <= 128; seed++) {
                const caseFile = investigate(side === 0 ? [stronger, weaker] : [weaker, stronger], seed);
                const winner = caseFile.result!.winner;
                if (winner !== 'draw') {
                    margin += winner === side ? 1 : -1;
                }
            }
            expect(margin).toBeGreaterThan(0);
        }
    }
);
