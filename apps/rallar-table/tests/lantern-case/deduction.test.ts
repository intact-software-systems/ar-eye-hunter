import { expect, it } from 'vitest';

import { createSeededRandom } from '../../../../packages/shared/random/create-seeded-random.ts';

import { computeDeal } from '../../src/lantern-case/evidence.ts';
import { createLanternCase, isDeal, lanternCase, toView } from '../../src/lantern-case/lantern-case.ts';
import { createMatch, playTurn } from '../../src/table-match.ts';

// The records connect Jun to the Mill and Bell, Ro to the Pier and Kite,
// and Liv to the Tower and Shell. Ro and the Tower are ruled out.
const chart = [0, 1, 2];
const deal = [chart, chart, chart, [1], [2], [1]];
const rules = createLanternCase([0, 1], () => deal);

it('generates exactly one consistent account among all 27 possibilities and rejects ambiguous records', () => {
    const draws = new Set<string>();
    const random = createSeededRandom(119);
    for (let i = 0; i < 100; i++) {
        const cards = computeDeal(random);
        draws.add(JSON.stringify(cards));
        const [roster, log, marks, witness, place, relic] = cards;
        let solutions = 0;
        for (const who of chart) {
            for (const where of chart) {
                for (const item of chart) {
                    if (roster[who] === where && log[where] === item && marks[item] === who && who !== witness[0] && where !== place[0] && item !== relic[0]) {
                        solutions++;
                    }
                }
            }
        }
        expect(solutions).toBe(1);
        expect(isDeal(cards)).toBe(true);
    }
    expect(draws.size).toBeGreaterThan(1);
    for (
        const invalid of [[chart, chart, chart, [1], [1], [1]], [chart, chart, chart, [0], [1], [2]], [[0, 0, 1], ...deal.slice(1)], [
            chart,
            chart,
            [1, 0, 2],
            [1],
            [2],
            [1]
        ], deal.slice(0, 5)]
    ) {
        expect(isDeal(invalid)).toBe(false);
    }
});

it('shares only investigated counts, locks one private conclusion and settles on the last seal', () => {
    const start = createMatch(rules, 'case');
    const read = { id: 'case', seat: 0, revision: 0, action: 0 };
    const open = playTurn(rules, start, read);
    expect(open.history).toEqual(['Red investigated']);
    expect(playTurn(rules, open, read)).toEqual(open);
    expect(toView(open.position, 0).notes).toEqual([{ lead: 0, values: [0, 1, 2] }]);
    const watch = toView(open.position, null);
    expect(watch).toEqual({ side: 1, records: [{ count: 1, sealed: false }, { count: 0, sealed: false }], notes: [], correct: [] });
    expect(toView(open.position, 1)).toEqual(watch);
    const sealed = rules.apply(open.position, 6).right!;
    const wrong = rules.apply(open.position, 32).right!;
    expect(toView(sealed, 0)).toEqual(toView(wrong, 0));
    expect(rules.apply(sealed, 0).left).toBeTruthy();
    expect(rules.apply(sealed, 6).right?.result?.winner).toBe(1);
    expect(rules.apply(wrong, 6).right?.result?.winner).toBe(0);
    const done = rules.apply(wrong, 7).right!;
    expect(done.result?.winner).toBe('draw');
    expect(toView(done, null)).toMatchObject({ answer: 6, correct: [false, false], notes: [] });
    expect(rules.apply(done, 1).left).toBeTruthy();
});

it('gives every detective six inspections, skips locked seats and breaks ties only by lead count', () => {
    for (const action of [null, -1, 5.5, 33, [], '0']) {
        expect(lanternCase.isAction(action)).toBe(false);
    }
    for (const seats of [[0, 1], [0, 1, 2], [0, 1, 2, 3]]) {
        const table = createLanternCase(seats, () => deal);
        let p = table.initial();
        for (const seat of seats.slice(0, -1)) {
            p = table.apply(p, seat === 0 ? 6 : 32).right!;
        }
        const final = seats.length - 1;
        expect(table.apply(p, 6).right?.result?.winner).toBe('draw');
        for (const lead of [0, 1, 2, 3, 4, 5]) {
            expect(p.side).toBe(final);
            p = table.apply(p, lead).right!;
            expect(table.apply(p, lead).left).toBeTruthy();
        }
        expect(table.apply(p, 6).right?.result?.winner).toBe(0);
    }
});
