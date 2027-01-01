import { expect, test } from 'vitest';

import { createSeededRandom } from '../../../../packages/shared/random/create-seeded-random.ts';

import { computerLevels } from '../../src/library/computer-levels.ts';
import { chooseTurn } from '../../src/word-ferries/choose-turn.ts';
import {
    cargo,
    delivery,
    findTiles,
    toCargoWord
} from '../../src/word-ferries/ports.ts';
import {
    createWordFerries,
    isDeal,
    toFerryAction,
    toView,
    wordFerries
} from '../../src/word-ferries/word-ferries.ts';

test('accepts ASCII case, requiring the posted vowel, minimum length and each copy of a letter', () => {
    expect(toCargoWord('  SaiL ')).toBe('SAIL');
    for (const typo of ['ＳＡＩＬ', 'saíl', 'SA IL', 'SA-IL', 'saıl', 'Sail!']) {
        expect(toCargoWord(typo)).toBe('');
    }
    expect(delivery('ANCHORLT', 1, 'ANCHOR')).toBe(6);
    expect(delivery('ANCHORLT', 1, 'OAR')).toBe(3);
    expect(delivery('ANCHORLT', 4, 'OAR')).toBe(0);
    expect(delivery('ANCHORLT', 2, 'ANCHOR')).toBe(0);
    expect(delivery('BREZEFSX', 2, 'BREEZE')).toBe(0);
    expect(delivery('BREEZEFS', 2, 'BREEZE')).toBe(6);
    expect(delivery('BREEZEFS', 2, 'BZZE')).toBe(0);
});

test('seat and spectator projections withhold cargo and never publish a missed attempt', () => {
    const deal = wordFerries.rules(2).initial().deal.toSpliced(0, 4, 'ANCHORLT', 'SAILORNT', 'MARINEST', 'TRAVELWF');
    const rules = createWordFerries([0, 1], () => deal);
    const first = rules.initial();
    expect(isDeal(deal)).toBe(true);
    expect(isDeal(deal.with(0, 'AAAAAAAA'))).toBe(false);
    expect(isDeal(deal.slice(1))).toBe(false);
    expect(toView(first, 0).rack).toBe('ANCHORLT');
    expect(toView(first, 1)).toEqual(toView(first, null));
    expect(toView(first, null)).not.toHaveProperty('deal');
    expect(rules.apply(first, 'SAIL').right).toBeUndefined();
    expect(wordFerries.isAction('sail')).toBe(false);
    const next = rules.apply(first, 'ANCHOR').right!;
    expect(next.scores).toEqual([6, 0]);
    expect(toView(next, 0).rack).toBe('');
    expect(toView(next, 1).rack).toBe(deal[1]);
    expect(rules.describe('ANCHOR', first)).toBe('Red · ANCHOR');
    expect(toFerryAction('Red · ANCHOR')).toBe('ANCHOR');
    expect(toFerryAction('Blue · pass')).toBe('pass');
    expect(toFerryAction('Blue · INVALID')).toBeUndefined();
});

test('every cargo supports short and long deliveries at both ports for its vowel', () => {
    for (const [index, racks] of cargo.entries()) {
        for (const rack of racks) {
            for (const crossing of [index + 1, index + 4]) {
                const view = { ...toView(wordFerries.rules(2).initial(), 0), rack, crossing };
                expect(chooseTurn(view, 'Expert', 0)).toHaveLength(6);
                expect(chooseTurn(view, 'Beginner', 0)).toHaveLength(crossing > 3 ? 4 : 3);
            }
        }
    }
});

test.each([2, 3, 4])('six crossings with %i seats settle a tied lead and hide all finished racks', (count) => {
    const rules = wordFerries.rules(count);
    let position = rules.initial();
    for (let index = 0; index < count * 6; index++) {
        const view = toView(position, position.side);
        const word = chooseTurn(view, 'Expert', .2)!;
        position = rules.apply(position, word).right!;
    }
    expect(position.scores).toEqual(Array(count).fill(36));
    expect(position.result?.winner).toBe('draw');
    expect(toView(position, 0).rack).toBe('');
    expect(chooseTurn(toView(position, 0), 'Expert', 0)).toBeUndefined();
    expect(rules.apply(position, 'pass').right).toBeUndefined();
});

test('stronger vocabulary earns more across both seats', () => {
    const random = createSeededRandom(43);
    const sample = Array.from({ length: 12 }, () => wordFerries.rules(2).initial().deal);
    for (const seat of [0, 1]) {
        const scores = computerLevels.map((level) => {
            let total = 0;
            for (const deal of sample) {
                const rules = createWordFerries([0, 1], () => deal);
                let position = rules.initial();
                for (let turn = 0; turn < 12; turn++) {
                    const action = position.side === seat ? chooseTurn(toView(position, seat), level, random())! : 'pass';
                    position = rules.apply(position, action).right!;
                }
                total += position.scores[seat];
            }
            return total;
        });
        for (let index = 1; index < scores.length; index++) {
            expect(scores[index]).toBeGreaterThan(scores[index - 1]);
        }
    }
});

test('typed duplicates reserve each cargo tile once, including before the word is complete', () => {
    expect(findTiles('BREEZEFS', 'EE')).toEqual([2, 3]);
    expect(findTiles('BREEZEFS', 'EEEE')).toEqual([2, 3, 5, -1]);
});
