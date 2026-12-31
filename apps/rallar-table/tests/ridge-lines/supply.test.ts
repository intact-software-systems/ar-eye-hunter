import { expect, it } from 'vitest';

import { ridgeLines, toRidgeAction } from '../../src/ridge-lines/ridge-lines.ts';
import { createMatch, playTurn } from '../../src/table-match.ts';

const rules = ridgeLines.rules(2);

function play(actions: readonly number[]) {
    let position = rules.initial();
    for (const action of actions) {
        const next = rules.apply(position, action).right;
        if (!next) {
            throw new Error('Unexpectedly rejected order ' + action);
        }
        expect(toRidgeAction(rules.describe(action, position, next))).toBe(action);
        position = next;
    }
    return position;
}

it('keeps camps protected and makes two consecutive turns when the opener rotates', () => {
    const start = rules.initial();
    for (const action of [null, -1, 22, 1.2, '4', [], {}]) {
        expect(ridgeLines.isAction(action)).toBe(false);
    }
    for (const action of [1, 2, 5, 7, 8, 11 + 9]) {
        expect(rules.apply(start, action).left).toBeTruthy();
    }
    expect(play([4, 5])).toMatchObject({ round: 2, side: 1, scores: [0, 0] });
    expect(play([4, 5, 9, 0])).toMatchObject({ round: 3, side: 0, scores: [0, 1] });
    expect(start.scores).toEqual([0, 0]);
});

it('cuts a route, denies reinforcement on an isolated ridge, and restores it by reconnecting', () => {
    // Blue has Lake pass and Sun ridge. Red travels through Snow ridge and cuts Lake.
    const cut = play([15, 5, 20, 19, 16, 1]);
    expect(cut.scores).toEqual([2, 1]);
    expect(rules.apply(cut, 20).left).toBeTruthy();
    expect(rules.apply(cut, 4).left).toBeTruthy();
    const restored = play([15, 5, 20, 19, 16, 1, 16, 0]);
    expect(restored.scores).toEqual([3, 2]);
});

it('neutralizes tied forces, otherwise leaves only the difference', () => {
    const tied = play([4, 5, 19, 19]);
    expect(tied.scores).toEqual([0, 0]);
    expect(tied.board[8]).toEqual({ owner: -1, strength: 0 });
    const red = play([4, 5, 8, 19]);
    expect(red.scores).toEqual([1, 0]);
    expect(red.board[8]).toEqual({ owner: 0, strength: 1 });
    const blue = play([4, 5, 19, 8]);
    expect(blue.board[8]).toEqual({ owner: 1, strength: 1 });
});

it('shifts the final point between leaders only once on a retried last capture', () => {
    const position = play([4, 5, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 8]);
    const start = { ...createMatch(rules, 'ridge'), position, revision: 15 };
    const order = { id: 'ridge', seat: 0, revision: 15, action: 19 };
    const won = playTurn(rules, start, order);
    expect(won.result).toEqual({ winner: 0, reason: 'Eight rounds · Red wins with 1 point.' });
    expect(won.position.scores).toEqual([1, 0]);
    expect(playTurn(rules, won, order)).toEqual(won);
    expect(rules.apply(won.position, 0).left).toBeTruthy();
    expect(rules.apply(position, 0).right?.result?.winner).toBe(1);
    expect(rules.apply(position, 8).right?.result?.winner).toBe('draw');
});
