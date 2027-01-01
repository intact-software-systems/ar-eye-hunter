import { expect, it } from 'vitest';

import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import { Referee } from '../server/referee.ts';
import { chooseTurn } from '../src/dominoes/choose-turn.ts';
import {
    createDominoes,
    dominoes,
    type Position
} from '../src/dominoes/dominoes.ts';

const rules = dominoes.rules(2);
const { deal } = createDominoes(createSeededRandom(1)).initial();

it('keeps the next tile and rival hand private, including after a draw and a reconnect', () => {
    const before: Position = { deal, side: 0, chain: [[2, 3]], hands: [[[0, 0]], [[4, 6]]], stock: [[1, 5], [3, 6]], passed: false };
    const room = new Referee({ ...dominoes, rules: () => ({ ...rules, initial: () => before }) }, 2, 'a');
    room.join('a');
    room.join('b');
    const id = room.read('a').match!.id;
    const draw = { kind: 'turn', id, revision: 0, action: 'draw' };
    room.accept('a', draw);
    room.accept('a', draw);
    room.join('b');
    expect(room.read('b').match).toEqual({
        id,
        revision: 1,
        history: ['Ruby drew a tile'],
        position: { side: 0, chain: [[2, 3]], hand: [[4, 6]], opponentCount: 2, stockCount: 1 }
    });
    expect(room.read('a').match?.position.hand).toEqual([[0, 0], [1, 5]]);
    room.accept('a', { ...draw, revision: 1 });
    expect(room.read('a').match?.position.hand).toEqual([[0, 0], [1, 5], [3, 6]]);
});

it('matches and orients either end, prohibits passing or drawing with a fit, scores the last tile', () => {
    const start: Position = { deal, side: 0, chain: [[1, 4]], hands: [[[1, 2], [1, 5]], [[2, 4], [6, 6]]], stock: [[0, 2]], passed: false };
    for (const action of ['draw', 'pass', [0, 'right'], [2, 'left']] as const) {
        expect(rules.apply(start, action).left).toBeDefined();
    }
    const first = rules.apply(start, [0, 'left']).right!;
    expect(first.chain).toEqual([[2, 1], [1, 4]]);
    expect(rules.apply(first, [0, 'left']).right?.chain[0]).toEqual([4, 2]);
    const second = rules.apply(first, [0, 'right']).right!;
    expect(second.chain.at(-1)).toEqual([4, 2]);
    const end = rules.apply({ ...second, hands: [[[2, 5]], [[6, 6]]] }, [0, 'right']).right!;
    expect(end.result).toEqual({ winner: 0, reason: 'Ruby went out · 12 points' });
    expect(rules.apply(end, 'draw').left).toBeDefined();
});

it('requires exhausting stock before passing and scores blocked rounds after two forced passes', () => {
    const start: Position = { deal, side: 0, chain: [[0, 1]], hands: [[[5, 6]], [[2, 4]]], stock: [[1, 6]], passed: false };
    expect(rules.apply(start, 'pass').left).toBeDefined();
    const first = rules.apply({ ...start, stock: [] }, 'pass').right!;
    expect(first.result).toBeUndefined();
    expect(rules.apply(first, 'pass').right?.result).toEqual({ winner: 1, reason: 'Blocked · Ivory earns 5 points' });
    expect(rules.apply({ ...first, hands: [[[2, 4]], [[3, 3]]] }, 'pass').right?.result?.winner).toBe('draw');
    const played = rules.apply({ ...first, hands: [[[5, 6]], [[1, 3], [3, 4]]] }, [0, 'right']).right!;
    expect(rules.apply(played, 'pass').right?.result).toBeUndefined();
});

it('accepts only draws, passes and complete placements', () => {
    expect([null, 'draw', 'pass', {}, [], [0, 'top'], [1.1, 'right'], [-1, 'left'], [0, 'left'], [1, 'right', 4]].filter(dominoes.isAction)).toEqual([
        'draw',
        'pass',
        [0, 'left']
    ]);
});

it.each(['Easy', 'Medium', 'Hard'] as const)('plays full %s rounds preserving every double-six tile', (level) => {
    const random = createSeededRandom(3);
    const seeded = createDominoes(random);
    const expected = Array.from({ length: 7 }, (_, high) => Array.from({ length: high + 1 }, (_, low) => low + '-' + high)).flat().sort();
    for (let game = 0; game < 12; game++) {
        let position = seeded.initial();
        expect(position.hands.map((hand) => hand.length)).toEqual([7, 7]);
        for (let ply = 0; ply < 70 && !position.result; ply++) {
            const view = dominoes.view(position, position.side);
            const move = chooseTurn(view, level, random())!;
            position = seeded.apply(position, move).right!;
            const tiles = [...position.chain, ...position.stock, ...position.hands.flat()];
            expect(tiles.map((tile) => tile.toSorted().join('-')).sort()).toEqual(expected);
            expect(position.chain.every(([left], i) => !i || position.chain[i - 1][1] === left)).toBe(true);
        }
        expect(position.result).toBeDefined();
    }
});
