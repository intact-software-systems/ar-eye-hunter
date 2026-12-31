import { expect, test } from 'vitest';

import { nightMarket, toMarketAction } from '../../src/night-market/night-market.ts';
import { createMatch, playTurn } from '../../src/table-match.ts';

const rules = nightMarket.rules(2);

function play(actions: readonly number[]) {
    let position = rules.initial();
    for (const action of actions) {
        const next = rules.apply(position, action).right;
        if (!next) {
            throw new Error('Rejected market order ' + action);
        }
        expect(toMarketAction(rules.describe(action, position, next))).toBe(action);
        position = next;
    }
    return position;
}

test('Tea sells once per day even across a retried sale and reopens when Blue starts the next day', () => {
    const start = createMatch(rules, 'tea');
    const sale = { id: 'tea', seat: 0, revision: 0, action: 1 };
    const sold = playTurn(rules, start, sale);
    expect(sold.position).toMatchObject({ side: 1, day: 1, scores: [3, 0], stock: [1, 2] });
    expect(playTurn(rules, sold, sale)).toEqual(sold);
    expect(rules.apply(sold.position, 1).right).toBeUndefined();
    expect(play([1, 0])).toMatchObject({ day: 2, side: 1, stock: [1, 5] });
    expect(play([1, 0, 1])).toMatchObject({ day: 2, scores: [3, 1], stock: [1, 4] });
    expect(start.position.stock).toEqual([2, 2]);
});

test('a personal Tea investment pays three extra per later sale without opening the stall twice', () => {
    const invested = play([4, 1, 0]);
    expect(rules.apply(invested, 4).right).toBeUndefined();
    expect(play([4, 1, 0, 1, 1])).toMatchObject({ day: 3, scores: [9, 3], stock: [0, 4] });
    const empty = play([4, 1, 0, 1, 1, 0, 0]);
    expect(rules.apply(empty, 2).right).toBeUndefined();
    expect(rules.apply(empty, 0).right?.stock).toEqual([3, 10]);
});

test('only a sale increases earnings and the highest total after six days wins', () => {
    const closed = play([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(closed.result?.winner).toBe(0);
    expect(closed.scores).toEqual([3, 0]);
    expect(rules.apply(closed, 0).right).toBeUndefined();
    for (const action of [-1, 1.5, 7, '1', [], null]) {
        expect(nightMarket.isAction(action)).toBe(false);
    }
    expect(toMarketAction('Red · Sell gold')).toBeUndefined();
});

test.each([2, 3, 4])('all %i seats can keep restocking and finish tied', (count) => {
    const game = nightMarket.rules(count);
    let position = game.initial();
    for (let day = 1; day <= 6; day++) {
        for (let turn = 0; turn < count; turn++) {
            expect(position).toMatchObject({ side: (day - 1 + turn) % count, day });
            position = game.apply(position, 0).right!;
        }
    }
    expect(position.result?.winner).toBe('draw');
    expect(position.stock).toEqual(Array(count).fill(20));
});
