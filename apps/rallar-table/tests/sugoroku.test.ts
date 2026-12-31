import { expect, it } from 'vitest';

import { createReferee } from '../server/create-referee.ts';
import { chooseTurn } from '../src/sugoroku/choose-turn.ts';
import { createSugoroku } from '../src/sugoroku/sugoroku.ts';

it('keeps the accepted die until a legal route is chosen, including after a reload', () => {
    const dice = [2, 6, 6];
    const rules = createSugoroku([0, 1], () => dice.shift()!);
    const start = rules.initial();
    expect(rules.apply(start, 'river').left).toBeTruthy();
    const rolled = rules.apply(start, 'roll').right!;
    expect(rolled).toMatchObject({ side: 0, die: 2, choosing: true, stops: [0, 0] });
    expect(rules.apply(rolled, 'roll').left).toBeTruthy();
    const detour = rules.apply(JSON.parse(JSON.stringify(rolled)), 'ridge').right!;
    expect(detour).toMatchObject({ side: 1, choosing: false, stops: [1, 0] });
    expect(rules.describe('ridge', rolled, detour)).toMatch(/Ridge.*4.*detour.*1/);
    const next = rules.apply(detour, 'roll').right!;
    expect(next.die).toBe(6);
    const gate = rules.apply(next, 'ridge').right!;
    expect(gate.stops).toEqual([1, 8]);
    const pending = rules.apply({ ...gate, stops: [7, 8] }, 'roll').right!;
    expect(rules.apply(pending, 'ridge').right?.stops).toEqual([8, 8]);
    expect(rules.apply(pending, 'river').right?.stops).toEqual([13, 8]);
});

it('skips a visit to the inn once and allows consecutive rests around the table', () => {
    const rules = createSugoroku([0, 1, 2, 3], () => 3);
    let position = rules.initial();
    for (const side of [0, 1, 2, 3]) {
        expect(position.side).toBe(side);
        position = rules.apply(rules.apply(position, 'roll').right!, 'ridge').right!;
    }
    expect(position).toMatchObject({ side: 0, stops: [5, 5, 5, 5], resting: [false, false, false, false] });
    const after = rules.apply(rules.apply(position, 'roll').right!, 'river').right!;
    expect(after).toMatchObject({ side: 1, stops: [8, 5, 5, 5] });
});

it('wins at or beyond the summit and rejects further turns', () => {
    const rules = createSugoroku([0, 1], () => 5);
    for (const side of [0, 1] as const) {
        const start = { ...rules.initial(), side, stops: [19, 20] };
        const finish = rules.apply(rules.apply(start, 'roll').right!, 'river').right!;
        expect(finish.result).toEqual({ winner: side, reason: expect.stringContaining('Summit') });
        expect(finish.stops[side]).toBe(24);
        expect(rules.apply(finish, 'roll').left).toBeTruthy();
        expect(chooseTurn(finish, 'Expert', 0)).toBeUndefined();
    }
});

it('referees Friend rolls for two to four seats, rejecting stale, forged and out-of-turn actions', () => {
    const player = { groupId: 'trail', principalId: 'a', owner: 'a', gameId: 'sugoroku', version: 1, count: 2 };
    expect(createReferee({ ...player, count: 5 })).toBeUndefined();
    expect(createReferee({ ...player, version: 2 })).toBeUndefined();
    for (const count of [2, 3, 4]) {
        const table = createReferee({ ...player, count })!;
        for (const actor of ['a', 'b', 'c', 'd'].slice(0, count)) {
            expect(table.join(actor)).toBe(true);
        }
        const id = table.read('a').match!.id;
        const turn = { kind: 'turn', id, revision: 0, action: 'roll' };
        table.accept('b', turn);
        for (const action of [6, { die: 6 }, 'ridge', 'valley']) {
            table.accept('a', { ...turn, action });
        }
        expect(table.read('a').match!.revision).toBe(0);
        table.accept('a', turn);
        const pending = table.read('b').match!;
        expect(pending).toMatchObject({ revision: 1, position: { side: 0, choosing: true, die: expect.any(Number) } });
        table.accept('a', turn);
        table.accept('a', { ...turn, revision: 1 });
        table.join('a');
        expect(table.read('a').match).toEqual(pending);
        const route = { ...turn, revision: 1, action: 'river' };
        table.accept('a', route);
        table.accept('a', route);
        expect(table.read('b').match).toMatchObject({ revision: 2, position: { side: 1, choosing: false } });
    }
});

it('chooses from the accepted die for both colours and finishes at every count and difficulty', () => {
    const rules = createSugoroku([0, 1], () => 3);
    for (const side of [0, 1] as const) {
        const choice = rules.apply({ ...rules.initial(), side }, 'roll').right!;
        expect(chooseTurn(choice, 'Expert', 0)).toBe('river');
        expect(chooseTurn(choice, 'Hard', 0)).toBe('ridge');
    }
    for (const count of [2, 3, 4]) {
        for (const level of ['Beginner', 'Easy', 'Medium', 'Hard', 'Expert'] as const) {
            const race = createSugoroku(Array.from({ length: count }, (_, i) => i), () => 4);
            let position = race.initial();
            for (let step = 0; step < 200 && !position.result; step++) {
                position = race.apply(position, chooseTurn(position, level, 0.42)!).right!;
            }
            expect(position.stops).toContain(24);
            expect(position.result?.winner).toBe(position.stops.indexOf(24));
        }
    }
});

it('qualifies Beginner below Easy and Expert above Hard from either seat across seeded journeys', () => {
    for (const [candidate, opponent] of [['Beginner', 'Easy'], ['Expert', 'Hard']] as const) {
        for (const seat of [0, 1]) {
            let wins = 0;
            for (let series = 1; series <= 500; series++) {
                let seed = 21383 * series;
                const race = createSugoroku([0, 1], () => {
                    seed = seed * 16807 % 2147483647;
                    return 1 + Math.floor(seed * 6 / 2147483647);
                });
                let position = race.initial();
                for (let step = 0; step < 200 && !position.result; step++) {
                    const level = position.side === seat ? candidate : opponent;
                    const pick = (step * 53 + series * 19) % 137 / 137;
                    const action = chooseTurn(position, level, pick)!;
                    position = race.apply(position, action).right!;
                }
                expect(position.result).toBeDefined();
                if (position.result?.winner === seat) {
                    wins++;
                }
            }
            if (candidate === 'Beginner') {
                expect(wins).toBeLessThan(250);
            }
            else {
                expect(wins).toBeGreaterThan(250);
            }
        }
    }
});
