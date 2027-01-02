import { expect, it } from 'vitest';

import { stigespillGames } from '../public-description.ts';
import { createReferee } from '../server/create-referee.ts';
import { chooseTurn } from '../src/stigespill/choose-turn.ts';
import { createStigespill, roll } from '../src/stigespill/stigespill.ts';
import { createMatch, playTurn } from '../src/table-match.ts';

const [stigespillGame, stigespillTacticalGame] = stigespillGames;

it('stays at 98 on four and wins there on two, with no extra rolls', () => {
    const rolls = [4, 6, 2];
    const rules = createStigespill(stigespillGame, [0, 1], () => rolls.shift()!);
    const start = { ...rules.initial(), pawns: [[98], [92]] };
    expect(rules.apply(start, 0).left).toBeTruthy();
    const pass = rules.apply(start, roll).right!;
    expect(pass).toMatchObject({ side: 1, pawns: [[98], [92]] });
    expect(rules.describe(roll, start, pass)).toMatch(/4.*pass/i);
    const shared = rules.apply(pass, roll).right!;
    expect(shared).toMatchObject({ side: 0, pawns: [[98], [98]] });
    const finish = rules.apply(shared, roll).right!;
    expect(finish.result).toEqual({ winner: 0, reason: expect.stringContaining('100') });
    expect(finish.pawns).toEqual([[100], [98]]);
    expect(rules.apply(finish, roll).left).toBeTruthy();
    expect(chooseTurn(finish, 'Expert', 0)).toBeUndefined();
});

it('climbs and slides once and replays an interrupted choice from the same referee rolls', () => {
    const turns = [roll, 1, roll, 0, roll];
    function play() {
        const rolls = [3, 2, 3];
        const rules = createStigespill(stigespillTacticalGame, [0, 1] as const, () => rolls.shift()!);
        let match = createMatch(rules, 'race');
        for (const action of turns) {
            match = playTurn(rules, match, { id: 'race', revision: match.revision, seat: match.position.side, action });
        }
        return { match, rules };
    }
    const { match, rules } = play();
    expect(match.position).toMatchObject({ side: 0, pawns: [[0, 23], [2, 0]], die: 3, choosing: true });
    expect(match.history[1]).toMatch(/3.*23/);
    expect(play().match).toEqual(match);
    expect(rules.apply(match.position, roll).left).toBeTruthy();
    const next = rules.apply(match.position, 1).right!;
    expect(next).toMatchObject({ side: 1, pawns: [[0, 6], [2, 0]], choosing: false });
    expect(rules.describe(1, match.position, next)).toMatch(/26.*6/);
});

it('requires both tactical pawns home and passes automatically only when neither can advance', () => {
    const rules = createStigespill(stigespillTacticalGame, [0, 1, 2, 3], () => 4);
    const start = { ...rules.initial(), side: 3 as const, pawns: [[0, 0], [0, 0], [0, 0], [97, 96]] };
    const pending = rules.apply(start, roll).right!;
    expect(rules.apply(pending, 0).left).toBeTruthy();
    const one = rules.apply(pending, 1).right!;
    expect(one).toMatchObject({ side: 0, pawns: [[0, 0], [0, 0], [0, 0], [97, 100]] });
    expect(one.result).toBeUndefined();
    const passed = rules.apply({ ...one, side: 3 }, roll).right!;
    expect(passed).toMatchObject({ side: 0, choosing: false, pawns: one.pawns });
    expect(rules.apply({ ...one, side: 3, choosing: true, die: 3 }, 0).right?.result?.winner).toBe(3);
});

it.each(['stigespill', 'stigespill-tactical'])('accepts only current seat actions and preserves the roll on %s rejoin', (gameId) => {
    const player = { groupId: 'race', principalId: 'a', owner: 'a', gameId, version: 1, count: 2 };
    expect(createReferee({ ...player, count: 5 })).toBeUndefined();
    expect(createReferee({ ...player, version: 2 })).toBeUndefined();
    for (const count of [2, 3, 4]) {
        const table = createReferee({ ...player, count })!;
        for (const actor of ['a', 'b', 'c', 'd'].slice(0, count)) {
            expect(table.join(actor)).toBe(true);
        }
        const id = table.read('a').match!.id;
        const command = { kind: 'turn', action: roll, id, revision: 0 };
        table.accept('b', command);
        for (const action of [0, 1, 6, 1.5, '-1', { die: 6 }]) {
            table.accept('a', { ...command, action });
        }
        expect(table.read('a').match?.revision).toBe(0);
        table.accept('a', command);
        const rolled = table.read('b').match!;
        expect(rolled.revision).toBe(1);
        expect(rolled.position).toMatchObject({ die: expect.any(Number), choosing: gameId === 'stigespill-tactical' });
        table.accept('a', command);
        table.accept('a', { ...command, revision: 1 });
        table.join('a');
        expect(table.read('a').match).toEqual(rolled);
        if (gameId === 'stigespill-tactical') {
            const move = { ...command, revision: 1, action: 1 };
            table.accept('a', move);
            table.accept('a', move);
            expect(table.read('b').match).toMatchObject({ revision: 2, position: { side: 1, choosing: false } });
        }
    }
});

it.each([stigespillGame, stigespillTacticalGame])('finishes $name at every count and level with referee rolls', (game) => {
    for (const count of [2, 3, 4]) {
        const seats = Array.from({ length: count }, (_, seat) => seat);
        const outcomes = [];
        for (const level of ['Beginner', 'Easy', 'Medium', 'Hard', 'Expert'] as const) {
            let seed = 27;
            const rules = createStigespill(game, seats, () => {
                seed = seed * 16807 % 2147483647;
                return 1 + Math.floor(seed * 6 / 2147483647);
            });
            let position = rules.initial();
            for (let step = 0; step < 3000 && !position.result; step++) {
                const action = chooseTurn(position, level, 0.75)!;
                position = rules.apply(position, action).right!;
            }
            const winner = position.pawns.findIndex((row) => row.every((square) => square === 100));
            expect(winner).toBeGreaterThanOrEqual(0);
            expect(position.result?.winner).toBe(winner);
            outcomes.push(position);
        }
        if (game.id === 'stigespill') {
            expect(outcomes).toEqual(Array(5).fill(outcomes[0]));
        }
    }
});

it('on either seat Expert climbs instead of taking a slide and Beginner leaves the opening', () => {
    const rules = createStigespill(stigespillTacticalGame, [0, 1], () => 2);
    for (const side of [0, 1] as const) {
        const pending = rules.apply({ ...rules.initial(), side, pawns: [[24, 1], [1, 24]] }, roll).right!;
        expect(chooseTurn(pending, 'Expert', 0.1)).toBe(1 - side);
        expect(chooseTurn(pending, 'Beginner', 0.9)).toBe(side);
    }
});
