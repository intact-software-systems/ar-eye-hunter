import { expect, it } from 'vitest';

import { chooseTurn } from '../src/ludo/choose-turn.ts';
import {
    createLudo,
    ludo,
    type Position
} from '../src/ludo/ludo.ts';
import {
    createMatch,
    playTurn,
    type Seat
} from '../src/table-match.ts';

it('requires a six to enter, allows passing only if stuck, and rolls once per accepted turn', () => {
    const rolls = [4, 6, 5, 2];
    const rules = createLudo([0, 1, 2, 3], () => rolls.shift()!);
    const start = createMatch(rules, 'race');
    const turn = { id: 'race', revision: 0, seat: 0, action: 0 };
    expect(playTurn(rules, start, turn)).toBe(start);
    const passed = playTurn(rules, start, { ...turn, action: -1 });
    expect(passed.position).toMatchObject({ side: 1, die: 6 });
    const enter = { ...turn, revision: 1, seat: 1 };
    expect(playTurn(rules, passed, { ...enter, action: -1 })).toBe(passed);
    const entered = playTurn(rules, passed, enter);
    expect(entered.position).toMatchObject({ side: 1, die: 5 });
    expect(entered.position.pawns[1]).toEqual([0, -1, -1, -1]);
    expect(playTurn(rules, entered, enter)).toBe(entered);
    expect(entered.history).toEqual(['Ruby 4 · Pass', 'Jade 6 · Pawn 1 enters']);
    expect(rolls).toEqual([2]);
});

it('sends captured opponents back to the yard and protects start and star squares', () => {
    const rules = createLudo([0, 1], () => 3);
    const position: Position<Seat> = { side: 0, die: 2, pawns: [[25, 24, 32, -1], [1, 0, 8, -1]] };
    expect(rules.apply(position, 0).right?.pawns).toEqual([[27, 24, 32, -1], [-1, 0, 8, -1]]);
    expect(rules.apply(position, 1).right?.pawns[1]).toEqual(position.pawns[1]);
    expect(rules.apply(position, 2).right?.pawns[1]).toEqual(position.pawns[1]);
    expect(chooseTurn(position, 'Hard', 0.5)).toBe(0);
});

it('allows jumping over any pawn but stacking only on protected squares and at home', () => {
    const rules = createLudo([0, 1], () => 1);
    const position: Position<Seat> = { side: 0, die: 2, pawns: [[4, 6, 8, -1], [5, -1, -1, -1]] };
    expect(rules.apply(position, 0).left).toBeDefined();
    expect(rules.apply(position, 1).right?.pawns[0]).toEqual([4, 8, 8, -1]);
    expect(rules.apply({ ...position, die: 3 }, 0).right?.pawns[0]).toEqual([7, 6, 8, -1]);
});

it('advances clockwise from the last seat and grants a second move after a six', () => {
    const rules = createLudo([0, 1, 2], () => 2);
    const position = { ...rules.initial(), side: 2, die: 6 } as const;
    const entered = rules.apply(position, 1).right!;
    expect(entered.side).toBe(2);
    expect(rules.apply(entered, 1).right?.side).toBe(0);
});

it('requires an exact finish, protects the final lane and awards victory without rolling again', () => {
    const rolls = [5, 1];
    const rules = createLudo([0, 1], () => rolls.shift()!);
    const position: Position<Seat> = { side: 1, die: 2, pawns: [[25, -1, -1, -1], [49, 56, 56, 56]] };
    const lane = rules.apply(position, 0).right!;
    expect(lane.pawns).toEqual([[25, -1, -1, -1], [51, 56, 56, 56]]);
    expect(rules.apply({ ...lane, side: 1, die: 6 }, 0).left).toBeDefined();
    const end = rules.apply({ ...lane, side: 1 }, 0).right!;
    expect(end.result?.winner).toBe(1);
    expect(rolls).toEqual([1]);
    expect(rules.apply(end, -1).left).toBeDefined();
    expect(chooseTurn(end, 'Hard', 0)).toBeUndefined();
});

it('rejects malformed pawn selections', () => {
    expect([-1, 0, 1, 2, 3, 4, -2, 0.5, '2', {}, null].filter(ludo.isAction)).toEqual([-1, 0, 1, 2, 3]);
});

it.each(['Easy', 'Medium', 'Hard'] as const)('finishes %s games at every supported size', (level) => {
    for (const seats of [[0, 1], [0, 1, 2], [0, 1, 2, 3]]) {
        let seed = 29;
        const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
        const rules = createLudo(seats, () => 1 + Math.floor(random() * 6));
        let position: Position = rules.initial();
        const played = new Set<number>();
        for (let ply = 0; ply < 1000 && !position.result; ply++) {
            played.add(position.side);
            const choice = chooseTurn(ludo.view(position, position.side), level, random())!;
            position = rules.apply(position, choice).right!;
        }
        expect(played.size).toBe(seats.length);
        const finished = position.pawns.findIndex(allHome);
        expect(finished).toBeGreaterThanOrEqual(0);
        expect(position.result?.winner).toBe(finished);
    }
});

function allHome(row: readonly number[]) {
    return row.every((step) => step === 56);
}
