import { expect, test } from 'vitest';

import { createFestivalFaces, toView } from '../../src/festival-faces/festival-faces.ts';
import { FestivalPlayer } from '../../src/festival-faces/festival-player.ts';
import { computerLevels } from '../../src/library/computer-levels.ts';

const targets = [[0, 4, 12, 15, 23], [7, 10, 11, 14, 22], [9, 3, 16, 0, 19]];
const rules = createFestivalFaces([0, 1], () => targets);

test('a restarted player guesses without needing the hidden target or a second preview', () => {
    const hidden = rules.apply(rules.initial(), 'hide').right!;
    const guess = new FestivalPlayer().chooseTurn(toView(hidden, 0), 'Expert', 0.18);
    expect(rules.apply(hidden, guess!).right?.side).toBe(1);
    expect(guess).not.toEqual(targets[0]);
});

test('both seats improve recall over the same three rounds at stronger levels', () => {
    const totals = computerLevels.map((level) => {
        const player = new FestivalPlayer();
        let position = rules.initial();
        for (let turn = 0; turn < 12; turn++) {
            const action = player.chooseTurn(toView(position, position.side), level, turn / 12);
            position = rules.apply(position, action!).right!;
        }
        expect(player.chooseTurn(toView(position, 0), level, 0)).toBeUndefined();
        return position.scores;
    });
    for (const seat of [0, 1]) {
        expect(totals.at(-1)?.[seat]).toBe(30);
        for (let index = 1; index < totals.length; index++) {
            expect(totals[index][seat]).toBeGreaterThan(totals[index - 1][seat]);
        }
    }
});
