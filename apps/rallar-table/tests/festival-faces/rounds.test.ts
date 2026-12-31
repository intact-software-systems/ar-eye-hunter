import { expect, test } from 'vitest';

import {
    createFestivalFaces,
    festivalFaces,
    isDeal,
    toView,
    type Action
} from '../../src/festival-faces/festival-faces.ts';
import { createMatch, playTurn } from '../../src/table-match.ts';

const targets = [[0, 4, 12, 15, 23], [7, 10, 11, 14, 22], [9, 3, 16, 0, 19]];
const rules = createFestivalFaces([0, 1], () => targets);

function play(actions: readonly Action[]) {
    let match = createMatch(rules, 'mask');
    for (const action of actions) {
        match = playTurn(rules, match, { id: 'mask', revision: match.revision, seat: match.position.side, action });
    }
    expect(match.revision).toBe(actions.length);
    return match;
}

test('only the current seat sees a preview, and submitted masks stay private through the last preview', () => {
    const initial = rules.initial();
    expect(toView(initial, 0).preview).toEqual(targets[0]);
    expect(toView(initial, 1)).toEqual(toView(initial, null));
    const hidden = play(['hide']);
    expect(toView(hidden.position, 0).preview).toBeUndefined();
    expect(toView(hidden.position, 0).placing).toBe(true);
    const first = play(['hide', [0, 4, 13, 20, 18]]);
    const alternative = play(['hide', targets[0]]);
    expect(first.history).toEqual(alternative.history);
    for (const seat of [0, 1, null]) {
        const view = toView(first.position, seat);
        expect(view).toEqual(toView(alternative.position, seat));
        expect(view.scores).toEqual([0, 0]);
        expect(view.preview).toEqual(seat === 1 ? targets[0] : undefined);
        expect(view).not.toHaveProperty('deal');
        expect(view).not.toHaveProperty('orders');
    }
});

test('two exact and three adjacent score seven, wrapping and diagonal neighbours miss', () => {
    const guesses = [[0, 4, 13, 20, 18], [6, 5, 12, 14, 22]];
    const round = play(['hide', guesses[0], 'hide', guesses[1]]);
    const spectator = toView(round.position, null);
    expect(spectator.scores).toEqual([7, 3]);
    expect(spectator.comparisons).toEqual([{ target: targets[0], masks: guesses }]);
    expect(spectator.preview).toBeUndefined();
    expect(toView(round.position, 0).preview).toEqual(targets[1]);
    const retry = playTurn(rules, round, { id: 'mask', revision: 3, seat: 1, action: guesses[1] });
    expect(retry.position.scores).toEqual([7, 3]);
    expect(retry.revision).toBe(4);
});

test('a player cannot skip Hide, reopen a preview, overlap features or submit an incomplete mask', () => {
    expect(rules.apply(rules.initial(), targets[0]).right).toBeUndefined();
    const hidden = play(['hide']).position;
    expect(rules.apply(hidden, 'hide').right).toBeUndefined();
    for (const action of [[0, 1, 2, 3], [0, 0, 2, 3, 4], [0, 1, 2, 3, 25], [1.5, 1, 2, 3, 4]]) {
        expect(festivalFaces.isAction(action)).toBe(false);
        expect(rules.apply(hidden, action).right).toBeUndefined();
    }
    expect(isDeal([targets[0], targets[1], targets[0]])).toBe(false);
});

test.each([2, 3, 4])('all %i players finish together after three masks and equal totals draw', (count) => {
    const game = festivalFaces.rules(count);
    let position = game.initial();
    expect(isDeal(position.deal)).toBe(true);
    for (const target of position.deal) {
        for (let seat = 0; seat < count; seat++) {
            expect(position.result).toBeUndefined();
            expect(position.side).toBe(seat);
            position = game.apply(position, 'hide').right!;
            position = game.apply(position, target).right!;
        }
    }
    expect(position.scores).toEqual(Array(count).fill(30));
    expect(position.result?.winner).toBe('draw');
    expect(toView(position, null).comparisons).toHaveLength(3);
    expect(game.apply(position, 'hide').right).toBeUndefined();
});

test('a single neighbouring placement wins when the other player misses every feature', () => {
    const second = [24, 4, 3, 0, 1];
    const third = [24, 10, 5, 8, 2];
    const match = play([
        'hide',
        [1, 15, 0, 2, 5],
        'hide',
        [10, 15, 0, 2, 5],
        'hide',
        second,
        'hide',
        second,
        'hide',
        third,
        'hide',
        third
    ]);
    expect(match.position.scores).toEqual([1, 0]);
    expect(match.result).toEqual({ winner: 0, reason: 'Red wins with 1 point' });
});
