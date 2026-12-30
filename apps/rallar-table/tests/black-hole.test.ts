import { expect, it } from 'vitest';

import { createReferee } from '../server/create-referee.ts';
import { blackHole, neighbours } from '../src/black-hole/black-hole.ts';
import { chooseTurn } from '../src/black-hole/choose-turn.ts';

const rules = blackHole.rules(2);
const edgeGame = [0, 1, 2, 5, 3, 6, 7, 8, 9, 10, 13, 19, 15, 11, 12, 18, 17, 14, 4, 20];

function play(actions: readonly number[]) {
    let position = rules.initial();
    for (const action of actions) {
        const next = rules.apply(position, action).right;
        if (!next) {
            throw new Error('Rejected cell ' + action);
        }
        position = next;
    }
    return position;
}

it('counts only adjacent cells across the three corners, an edge and an interior point', () => {
    expect(neighbours[0]).toEqual([1, 2]);
    expect(neighbours[15]).toEqual([10, 16]);
    expect(neighbours[20]).toEqual([14, 19]);
    expect(neighbours[16]).toEqual([10, 11, 15, 17]);
    expect(neighbours[7]).toEqual([3, 4, 6, 8, 11, 12]);
});

it('places each number twice in order and awards the lower sum around the only empty cell', () => {
    const before = play(edgeGame.slice(0, -1));
    expect(before.result).toBeUndefined();
    const final = play(edgeGame);
    expect(final.board).toEqual([1, -1, 2, 3, 10, -2, -3, 4, -4, 5, -5, -7, 8, 6, -9, 7, 0, 9, -8, -6, -10]);
    expect(final.result).toEqual({ winner: 1, reason: 'F2 · Red 16 · Blue 12. Lower sum wins.' });
    expect(rules.apply(final, 16).left).toBeTruthy();
});

it('awards Red 3 + 8 against Blue 7 + 6 and draws on equal totals', () => {
    const actions = [0, 1, 2, 3, 10, 4, 5, 6, 7, 8, 9, 17, 12, 11, 15, 13, 14, 18, 19, 20];
    expect(play(actions).result).toEqual({ winner: 0, reason: 'F2 · Red 11 · Blue 13. Lower sum wins.' });
    expect(play(Array.from({ length: 20 }, (_, index) => index + 1)).result?.winner).toBe('draw');
});

it('checks the two-seat version, turn owner, revision and target on the Friend referee', () => {
    const player = { groupId: 'g', principalId: 'a', owner: 'a', gameId: 'black-hole', version: 1, count: 2 };
    expect(createReferee({ ...player, count: 3 })).toBeUndefined();
    expect(createReferee({ ...player, version: 2 })).toBeUndefined();
    const table = createReferee(player);
    if (!table || !table.join('a') || !table.join('b')) {
        throw new Error('No Black Hole table');
    }
    const id = table.read('a').match?.id;
    if (!id) {
        throw new Error('No Black Hole match');
    }
    const turn = { kind: 'turn', id, revision: 0, action: 0 };
    table.accept('b', turn);
    for (const action of [-1, 21, 0.5, '0', { cell: 0 }]) {
        table.accept('a', { ...turn, action });
    }
    expect(table.read('a').match?.revision).toBe(0);
    table.accept('a', turn);
    table.accept('a', turn);
    table.accept('b', { ...turn, action: 2 });
    table.accept('b', { ...turn, revision: 1 });
    expect(table.read('a').match?.history).toEqual(['Red 1 · A1']);
    table.accept('b', { ...turn, revision: 1, action: 1 });
    table.accept('a', { ...turn, action: 2 });
    expect(table.read('a').match?.history).toEqual(['Red 1 · A1', 'Blue 1 · B1']);
    expect(table.read('b').match).toEqual(table.read('a').match);
});

it('chooses the winning last placement on Expert and offers an opening on Beginner', () => {
    const position = play(edgeGame.slice(0, -1));
    expect(chooseTurn(position, 'Expert', 0)).toBe(20);
    expect(chooseTurn(position, 'Beginner', 0)).toBe(16);
    expect(chooseTurn(play(edgeGame), 'Expert', 0)).toBeUndefined();
});
