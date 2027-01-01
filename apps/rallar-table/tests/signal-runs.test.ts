import {
    assert,
    expect,
    it
} from 'vitest';

import { computeShuffledOrder } from '@shared/random/compute-shuffled-order.ts';

import { createReferee } from '../server/create-referee.ts';
import { catalogue, playerCounts } from '../src/catalogue.ts';
import { levelsFor } from '../src/library/difficulty.ts';
import { isPrivateGame } from '../src/local/private-turn.ts';
import { chooseTurn } from '../src/signal-runs/choose-turn.ts';
import { tiles } from '../src/signal-runs/routes.ts';
import { createSignalRuns, signalRuns } from '../src/signal-runs/signal-runs.ts';

it('offers private Signal Runs for two to four players', () => {
    const game = catalogue.find((entry) => entry.name === 'Signal Runs');
    expect(game).toMatchObject({ id: 'signal-runs', version: 1, category: 'Strategy' });
    expect(playerCounts(game!)).toEqual([2, 3, 4]);
    expect(isPrivateGame('signal-runs')).toBe(true);
});

it('keeps Friend draws and rejected drafts out of every other seat and the public record', () => {
    const player = { groupId: 'signal', principalId: 'a', owner: 'a', gameId: 'signal-runs', version: 1, count: 2 };
    expect(createReferee({ ...player, count: 5 })).toBeUndefined();
    expect(createReferee({ ...player, version: 0 })).toBeUndefined();
    for (const count of [2, 3, 4]) {
        const table = createReferee({ ...player, count });
        assert(table);
        const actors = ['a', 'b', 'c', 'd'].slice(0, count);
        for (const actor of actors) {
            table.join(actor);
        }
        const before = table.read('a').match!;
        const other = table.read('b').match!;
        assert('routes' in before.position && 'routes' in other.position);
        const turn = { kind: 'turn', revision: 0, id: before.id, action: 'draw' };
        table.accept('b', turn);
        for (const action of ['pass', [], {}, ['A1A1A1'], ['A1A3A4'], ['A1A2A3', other.position.rack.join('')]]) {
            table.accept('a', { ...turn, action });
        }
        expect(table.read('a').match).toEqual(before);
        table.accept('a', turn);
        table.accept('a', turn);
        const after = table.read('a').match!;
        assert('routes' in after.position);
        expect(after.position.rack.length).toBe(6);
        expect(table.read('b').match).toMatchObject({ revision: 1, history: ['Red drew a tile'], position: { rack: other.position.rack, side: 1 } });
        for (const actor of actors.slice(1)) {
            const serialized = JSON.stringify(table.read(actor));
            for (const tile of after.position.rack) {
                expect(serialized).not.toContain('"' + tile + '"');
            }
        }
    }
});

it('conserves the table through a split, claims each goal once and scores the last rack', () => {
    const rules = signalRuns.rules(2);
    const start = { ...rules.initial(), racks: [['A1', 'A2', 'A3', 'A4', 'B4'], ['C4', 'D4', 'B5', 'B6', 'B7']] };
    const first = rules.apply(start, ['A1A2A3A4']).right!;
    expect(first.scores).toEqual([13, 0]);
    const next = rules.apply(first, ['A1A2A3A4', 'B5B6B7']).right!;
    expect(next.scores).toEqual([13, 6]);
    const end = rules.apply(next, ['A1A2A3A4', 'B4B5B6B7']).right!;
    expect(end.scores).toEqual([21, 6]);
    expect(end.result?.winner).toBe(0);
    expect(rules.apply(end, 'draw').left).toBeTruthy();

    const split = { ...first, racks: [['B4'], ['C4', 'D4', 'B5']] };
    const saved = structuredClone(split);
    for (const action of [['A1A2A3A4'], ['A1A2A3', 'B4C4D4'], ['A1A2A3A4', 'A4C4D4'], ['A1A2A3', 'A4C4B5'], ['A1A2A3', 'C4D4']]) {
        expect(rules.apply(split, action).left).toBeTruthy();
    }
    expect(split).toEqual(saved);
    const after = rules.apply(split, ['A1A2A3', 'A4C4D4']).right!;
    expect(after.racks).toEqual([['B4'], ['B5']]);
    expect(after.scores).toEqual([13, 9]);
});

it('ends on a full circuit of passes after the final draw and settles tied scores', () => {
    const rules = signalRuns.rules(3);
    const start = { ...rules.initial(), stock: ['B2'] };
    const first = rules.apply(start, 'draw').right!;
    expect(rules.apply(first, 'draw').left).toBeTruthy();
    const second = rules.apply(first, 'pass').right!;
    const third = rules.apply(second, 'pass').right!;
    expect(third.result).toBeUndefined();
    expect(rules.apply(third, 'pass').right?.result?.winner).toBe('draw');
    expect(rules.apply({ ...third, scores: [0, 2, 0] }, 'pass').right?.result?.winner).toBe(1);
});

it('qualifies private computer levels from both seats using identical shuffled deals', () => {
    expect(levelsFor('signal-runs')).toEqual(['Beginner', 'Easy', 'Medium', 'Hard', 'Expert']);
    for (const side of [0, 1]) {
        for (const [level, opponent] of [['Beginner', 'Easy'], ['Expert', 'Hard']] as const) {
            let wins = 0;
            let losses = 0;
            for (let seed = 1; seed <= 60; seed++) {
                let state = seed * 21383;
                const random = () => {
                    state = state * 16807 % 2147483647;
                    return state / 2147483647;
                };
                const rules = createSignalRuns([0, 1], () => computeShuffledOrder(tiles, random));
                let position = rules.initial();
                while (!position.result) {
                    const action = chooseTurn(signalRuns.view(position, position.side), position.side === side ? level : opponent, random());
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
                expect(wins).toBeGreaterThan(30);
            }
        }
    }
}, 30000);

it('can finish all seat counts at every level with only the acting rack', () => {
    for (const count of [2, 3, 4]) {
        const rules = createSignalRuns(Array.from({ length: count }, (_, index) => index), () => computeShuffledOrder(tiles, () => 0.48));
        for (const level of ['Beginner', 'Easy', 'Medium', 'Hard', 'Expert'] as const) {
            let position = rules.initial();
            for (let revision = 0; revision < 120 && !position.result; revision++) {
                const view = signalRuns.view(position, position.side);
                expect(view.rack).toEqual(position.racks[position.side]);
                expect(view).not.toHaveProperty('racks');
                expect(view).not.toHaveProperty('deal');
                expect(view).not.toHaveProperty('stock');
                position = rules.apply(position, chooseTurn(view, level, 0.31)!).right!;
            }
            expect(position.result).toBeDefined();
            expect(chooseTurn(signalRuns.view(position, 0), level, 0)).toBeUndefined();
        }
    }
});
