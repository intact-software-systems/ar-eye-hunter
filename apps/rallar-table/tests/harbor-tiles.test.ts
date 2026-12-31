import { expect, it } from 'vitest';

import { createReferee } from '../server/create-referee.ts';
import { catalogue, playerCounts } from '../src/catalogue.ts';
import { chooseTurn } from '../src/harbor-tiles/choose-turn.ts';
import { harborTiles } from '../src/harbor-tiles/harbor-tiles.ts';

it('offers the harbour for two to four people', () => {
    const game = catalogue.find((game) => game.name === 'Harbor Tiles');
    expect(game).toMatchObject({ id: 'harbor-tiles', version: 1, category: 'Strategy' });
    expect(playerCounts(game!)).toEqual([2, 3, 4]);
});

it('accepts only complete in-bounds port connections and replays a single immutable Friend placement', () => {
    const player = { groupId: 'sea', principalId: 'a', owner: 'a', gameId: 'harbor-tiles', version: 1, count: 2 };
    expect(createReferee({ ...player, count: 5 })).toBeUndefined();
    expect(createReferee({ ...player, version: 0 })).toBeUndefined();
    for (const count of [2, 3, 4]) {
        const table = createReferee({ ...player, count });
        expect(table).toBeDefined();
        if (!table) {
            return;
        }
        for (const actor of ['a', 'b', 'c', 'd'].slice(0, count)) {
            expect(table.join(actor)).toBe(true);
        }
        const start = table.read('a').match!;
        const turn = { kind: 'turn', id: start.id, revision: 0, action: 'Pier 0° B1' };
        table.accept('b', turn);
        for (const action of [0, {}, 'pass', 'Pier 360° B1', 'Hook 0° B1 extra', 'Pier 180° B1', 'Pier 0° A1', 'Pier 0° B2', 'Pier 0° F1']) {
            table.accept('a', { ...turn, action });
        }
        expect(table.read('a').match).toEqual(start);
        table.accept('a', turn);
        table.accept('a', turn);
        table.join('b');
        const after = table.read('b').match!;
        expect(after).toMatchObject({ revision: 1, history: ['Red · Pier 0° B1'], position: { side: 1, last: [1, 2, 3] } });
        expect(table.read('a').match).toEqual(after);
        table.accept('b', { ...turn, revision: 1, action: 'Pier 180° F7' });
        expect(table.read('a').match?.revision).toBe(2);
    }
});

it('scores once per square plus lighthouse bonuses, with marked ends on a flipped hook', () => {
    const rules = harborTiles.rules(2);
    const red = rules.apply(rules.initial(), 'Pier 0° B1').right!;
    expect(rules.initial().scores).toEqual([0, 6]);
    expect(red.scores).toEqual([6, 6]);
    const blue = rules.apply(red, 'Hook 180° F7').right!;
    expect(blue.last).toEqual([47, 46, 45, 38]);
    expect(blue.scores).toEqual([6, 13]);
    expect(blue.ports.filter(Boolean)).toHaveLength(6);
    for (const action of ['Raft 90° C2', 'Pier 90° D2', 'Hook 180° E1', 'Bend 0° D1']) {
        expect(rules.apply(blue, action).left).toBeTruthy();
    }
    expect(rules.apply(blue, 'Hook flip-270° D2').right?.scores).toEqual([15, 13]);
});

it('skips seats with no connected placement and awards a draw only for equal leaders', () => {
    const rules = harborTiles.rules(3);
    const start = { ...rules.initial(), remaining: [['Raft', 'Pier'], ['Hook'], ['Bend']], scores: [0, 8, 4] };
    const board = [...start.board];
    for (const cell of [5, 13, 41, 47]) {
        board[cell] = 1;
    }
    const again = rules.apply({ ...start, board }, 'Pier 0° B1').right!;
    expect(again).toMatchObject({ side: 0, passed: [1, 2] });
    const tied = rules.apply(again, 'Raft 90° D2').right!;
    expect(tied.result?.winner).toBe('draw');
    expect(rules.apply(tied, 'Raft 0° E1').left).toBeTruthy();
    expect(rules.apply({ ...again, scores: [7, 8, 4] }, 'Raft 90° D2').right?.result?.winner).toBe(0);
});

it('gives every worker level a legal move until the harbour closes at all seat counts', () => {
    for (const count of [2, 3, 4]) {
        const rules = harborTiles.rules(count);
        for (const level of ['Beginner', 'Easy', 'Medium', 'Hard', 'Expert'] as const) {
            let position = rules.initial();
            for (let turn = 0; turn < count * 5 && !position.result; turn++) {
                const action = chooseTurn(position, level, 0.37);
                position = rules.apply(position, action!).right!;
                expect(position).toBeDefined();
            }
            expect(position.result).toBeDefined();
            expect(chooseTurn(position, level, 0)).toBeUndefined();
        }
    }
});

it('defends against Blue when Red must pass after Green’s move', () => {
    const rules = harborTiles.rules(3);
    let position = rules.initial();
    for (
        const action of [
            'Pier flip-90° A4',
            'Raft 0° E7',
            'Pier 180° F1',
            'Raft flip-270° A5',
            'Pier 180° E6',
            'Hook 270° B3',
            'Hook 180° D7',
            'Hook 270° C5',
            'Raft 0° E2',
            'Wake 270° F6'
        ]
    ) {
        position = rules.apply(position, action).right!;
    }
    expect(position.side).toBe(2);
    const exposed = rules.apply(position, 'Bend 90° E3').right!;
    expect(exposed).toMatchObject({ side: 1, passed: [0] });
    expect(rules.apply(exposed, 'Bend 270° F4').right?.result?.winner).toBe(1);

    const action = chooseTurn(position, 'Expert', 0.5);
    expect(rules.apply(position, action!).right?.result?.winner).toBe(2);
});

it('claims the centre beacon from either dock and qualifies levels in seeded seat swaps', () => {
    const rules = harborTiles.rules(2);
    const red = rules.apply(rules.initial(), 'Pier 0° B1').right!;
    const both = rules.apply(red, 'Pier 180° F7').right!;
    for (const side of [0, 1]) {
        const before = { ...both, side };
        expect(rules.apply(before, chooseTurn(before, 'Expert', 0.5)!).right?.board[24]).toBe(side);
        for (const [level, opponent] of [['Beginner', 'Easy'], ['Expert', 'Hard']] as const) {
            let wins = 0;
            let losses = 0;
            for (let seed = 1; seed <= 40; seed++) {
                let position = rules.initial();
                let random = seed * 21383;
                while (!position.result) {
                    random = random * 16807 % 2147483647;
                    const action = chooseTurn(position, position.side === side ? level : opponent, random / 2147483647);
                    position = rules.apply(position, action!).right!;
                }
                if (position.result.winner === side) {
                    wins++;
                }
                else if (position.result.winner !== 'draw') {
                    losses++;
                }
            }
            if (level === 'Beginner') {
                expect(losses).toBeGreaterThan(wins);
            }
            else {
                expect(wins).toBeGreaterThan(20);
            }
        }
    }
}, 30000);
