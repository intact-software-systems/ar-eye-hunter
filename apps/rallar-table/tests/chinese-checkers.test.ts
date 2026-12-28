import { expect, it } from 'vitest';

import { chineseCheckers, destinations, type Position } from '../src/chinese-checkers/chinese-checkers.ts';
import { chooseTurn } from '../src/chinese-checkers/choose-turn.ts';

it('sets up opposite pairs for two and four, alternating camps for three and a full star for six', () => {
    for (const [count, tips] of [[2, [120, 0]], [3, [120, 10, 22]], [4, [120, 98, 0, 22]], [6, [120, 98, 10, 0, 22, 110]]] as const) {
        const position = chineseCheckers.rules(count).initial();
        expect(position.board).toHaveLength(121);
        expect(position.side).toBe(0);
        for (const [seat, tip] of tips.entries()) {
            expect(position.board[tip]).toBe(seat);
            expect(position.board.filter((owner) => owner === seat)).toHaveLength(10);
        }
    }
});

const rules = chineseCheckers.rules(2);

function middle(): Position {
    const board = Array(121).fill(-1);
    board[60] = 0;
    board[61] = 1;
    board[63] = 0;
    return { board, side: 0, count: 2 };
}

it('allows a step or connected hops over either colour, never mixing the two or taking a marble', () => {
    const position = middle();
    expect(rules.apply(position, { from: 60, to: 59 }).right?.board[59]).toBe(0);
    const jumped = rules.apply(position, { from: 60, to: 64 }).right!;
    expect(jumped.board.slice(60, 65)).toEqual([-1, 1, -1, 0, 0]);
    expect(jumped.side).toBe(1);
    for (const to of [58, 60, 61, 63, 65]) {
        expect(rules.apply(position, { from: 60, to }).left).toBeDefined();
    }
    expect(rules.apply(position, { from: 61, to: 62 }).left).toBeDefined();
});

it('keeps marbles in goal, exchanges a blocking defender, and awards the tenth arrival', () => {
    const board = Array(121).fill(-1);
    board.fill(0, 0, 9);
    board[9] = 1;
    board[17] = 0;
    const position = { board, side: 0, count: 2 };
    expect(rules.apply(position, { from: 8, to: 16 }).left).toBeDefined();
    const finish = rules.apply(position, { from: 17, to: 9 }).right!;
    expect(finish.board[17]).toBe(1);
    expect(finish.result?.winner).toBe(0);
    expect(chooseTurn(finish, 'Hard', 0)).toBeUndefined();
});

it('rejects missing, fractional or out-of-board commands', () => {
    const move = { from: 110, to: 102 };
    expect([null, [], { from: 1 }, { from: 0, to: 121 }, { from: -1, to: 0 }, { from: 1.5, to: 0 }, move].filter(chineseCheckers.isAction)).toEqual([move]);
});

it.each(['Easy', 'Medium', 'Hard'] as const)('finishes %s games with ten marbles per player', (level) => {
    for (const count of [2, 3, 4, 6]) {
        const game = chineseCheckers.rules(count);
        let position = game.initial();
        for (let ply = 0; ply < 1000 && !position.result; ply++) {
            const action = chooseTurn(position, level, (ply * 0.618) % 1)!;
            position = game.apply(position, action).right!;
        }
        expect(position.result?.winner).toBeTypeOf('number');
        for (let seat = 0; seat < count; seat++) {
            expect(position.board.filter((owner) => owner === seat)).toHaveLength(10);
        }
    }
});

it('pushes a blocking marble out of the tip even when the outer goal rows are filled', () => {
    const board = Array(121).fill(-1);
    board.fill(1, 111);
    board[120] = 0;
    const next = rules.apply({ board, side: 1, count: 2 }, { from: 119, to: 120 }).right;
    expect(next?.board[120]).toBe(1);
    expect(next?.board[119]).toBe(0);
});

it.each([2, 3, 4, 6])('finishes against passive opponents at a %i-player table', (count) => {
    for (const level of ['Easy', 'Medium', 'Hard'] as const) {
        const game = chineseCheckers.rules(count);
        let position = game.initial();
        for (let turn = 0; turn < count * 240 && !position.result; turn++) {
            if (position.side === 1) {
                position = game.apply(position, chooseTurn(position, level, 0.5)!).right!;
            }
            else {
                const from = position.board.findIndex((_, index) => destinations(position, index).length > 0);
                const to = Math.min(...destinations(position, from));
                position = game.apply(position, { from, to }).right!;
            }
        }
        expect(position.result?.winner).toBe(1);
    }
});

it('automatically skips a trapped player and records the skipped turn for everyone', () => {
    const game = chineseCheckers.rules(3);
    const board = Array(121).fill(-1);
    const seats = [
        [111, 112, 113, 114, 115, 116, 117, 118, 119, 120],
        [56, 57, 67, 78, 79, 89, 90, 91, 102, 103],
        [72, 73, 83, 82, 92, 93, 94, 104, 105, 106]
    ];
    for (const [seat, marbles] of seats.entries()) {
        for (const index of marbles) {
            board[index] = seat;
        }
    }
    const position = { board, count: 3, side: 2 };
    const move = { from: 83, to: 81 };
    const next = game.apply(position, move).right!;
    expect(next.side).toBe(1);
    expect(game.describe(move, position, next)).toContain('Coral passes');
});
