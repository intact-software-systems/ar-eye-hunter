import { expect, it } from 'vitest';

import { chooseTurn } from '../../src/hex/choose-turn.ts';
import { hex, type Position } from '../../src/hex/hex.ts';
import type { Seat } from '../../src/table-match.ts';

// Expert needs about 4 s for the 30 positions on a free runner, too near the default limit of 5 s for a slower one.
const searchTimeLimitMs = 20_000;
const levels = ['Beginner', 'Easy', 'Medium', 'Hard', 'Expert'] as const;

it.each(levels)('%s fills the only gap to connect or stop the other side', (level) => {
    const vertical = [5, 16, 27, 38, 49, 71, 82, 93, 104, 115];
    const horizontal = [55, 56, 57, 58, 59, 61, 62, 63, 64, 65];
    const fillers = [0, 1, 2, 3, 4, 6, 7, 8, 9, 10];
    expect(chooseTurn(createPosition(vertical, fillers, 0), level, 0.999)).toBe(60);
    expect(chooseTurn(createPosition(vertical, fillers.slice(1), 1), level, 0.999)).toBe(60);
    expect(chooseTurn(createPosition(fillers, horizontal, 0), level, 0.999)).toBe(60);
    expect(chooseTurn(createPosition([...fillers, 11], horizontal, 1), level, 0.999)).toBe(60);
});

it('Beginner places a stone after a central opening even when Easy samples the swap', () => {
    const opening = hex.apply(hex.initial(), 60).right!;
    const sample = 1 - Number.EPSILON;
    expect(chooseTurn(opening, 'Easy', sample)).toBe('swap');
    const placement = chooseTurn(opening, 'Beginner', sample);
    expect(placement).toBeTypeOf('number');
    expect(hex.apply(opening, placement!).right).toBeDefined();
});

it.each(['Medium', 'Hard', 'Expert'] as const)('%s swaps a central opening', (level) => {
    const opening = hex.apply(hex.initial(), 60).right!;
    expect(chooseTurn(opening, level, 0.25)).toBe('swap');
});

it.each(levels)('%s fills the contested gap on the bottom edge and stops after winning', (level) => {
    const position = createPosition(
        [5, 16, 27, 38, 49, 60, 71, 82, 93, 104],
        [110, 111, 112, 113, 114, 116, 117, 118, 119, 120],
        0
    );
    const action = chooseTurn(position, level, 0);
    expect(action).toBe(115);
    const won = hex.apply(position, 115).right!;
    expect(chooseTurn(won, level, 0)).toBeUndefined();
});

it.each(levels)('%s returns legal turns across 30 fixed opening, middle and late positions', (level) => {
    const samples: number[] = [];
    let position = hex.initial();
    for (let turn = 0; turn < 100; turn++) {
        if (turn < 10 || (turn >= 45 && turn < 55) || turn >= 90) {
            const start = performance.now();
            const action = chooseTurn(position, level, 0.375);
            samples.push(performance.now() - start);
            expect(action).toBeDefined();
            expect(hex.apply(position, action!).right).toBeDefined();
        }
        position = hex.apply(position, (60 + 37 * turn) % 121).right!;
        expect(position, 'Fixture ended on turn ' + (turn + 1)).toBeDefined();
    }
    samples.sort((left, right) => left - right);
    console.info(level, 'Hex search ms', { median: (samples[14] + samples[15]) / 2, p95: samples[28], max: samples[29] });
}, searchTimeLimitMs);

function createPosition(red: readonly number[], blue: readonly number[], side: Seat): Position {
    const board = Array<Seat | null>(121).fill(null);
    for (const cell of red) {
        board[cell] = 0;
    }
    for (const cell of blue) {
        board[cell] = 1;
    }
    return { board, side };
}
