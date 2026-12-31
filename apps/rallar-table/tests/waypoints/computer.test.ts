import { expect, it } from 'vitest';

import { createSeededRandom } from '../../../../packages/shared/random/create-seeded-random.ts';

import { chooseTurn } from '../../src/waypoints/choose-turn.ts';
import { createWaypoints, toView } from '../../src/waypoints/waypoints.ts';

it('plays from every seat without the other goals and stops at the summit', () => {
    for (const seats of [[0, 1], [0, 1, 2], [0, 1, 2, 3]]) {
        const rules = createWaypoints(seats, () => [1, 4, 3, 0, 2, 5]);
        let position = rules.initial();
        const random = createSeededRandom(7);
        for (let turn = 0; turn < 8 * seats.length; turn++) {
            const view = toView(position, position.side);
            expect(view.goals).toEqual([]);
            expect(chooseTurn(toView(position, null), 'Expert', random())).toBeUndefined();
            const action = chooseTurn(view, 'Expert', random());
            position = rules.apply(position, action!).right!;
        }
        expect(position.result).toBeDefined();
        expect(chooseTurn(toView(position, 0), 'Expert', 0)).toBeUndefined();
    }
});

it('stronger routes earn more wins across mirrored seats and six goal pairs', () => {
    const levels = ['Beginner', 'Easy', 'Medium', 'Hard', 'Expert'] as const;
    for (const [index, level] of levels.entries()) {
        if (index === 0) {
            continue;
        }
        let margin = 0;
        for (let goal = 0; goal < 6; goal++) {
            const deal = Array.from({ length: 6 }, (_, card) => (card + goal) % 6);
            const rules = createWaypoints([0, 1], () => deal);
            for (let seed = 0; seed < 8; seed++) {
                const random = createSeededRandom(seed + 1);
                let position = rules.initial();
                while (!position.result) {
                    const side = position.side;
                    const action = chooseTurn(toView(position, side), side === seed % 2 ? level : levels[index - 1], random());
                    position = rules.apply(position, action!).right!;
                }
                if (position.result.winner !== 'draw') {
                    margin += position.result.winner === seed % 2 ? 1 : -1;
                }
            }
        }
        expect(margin, level).toBeGreaterThan(0);
    }
});
