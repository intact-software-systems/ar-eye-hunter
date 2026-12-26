import { expect, it } from 'vitest';

import {
    colours,
    legalTurns,
    morris,
    type Position
} from '../../src/morris/morris.ts';

function setup(ivory: number[], onyx: number[]): Position {
    return {
        ...morris.initial(),
        reserves: [0, 0],
        board: Array.from({ length: 24 }, (_, i) => ivory.includes(i) ? 0 : onyx.includes(i) ? 1 : null)
    };
}

it('places nine per side before movement and records the placement', () => {
    const initial = morris.initial();
    expect(colours[initial.side]).toBe('Ivory');
    expect(initial.reserves).toEqual([9, 9]);
    expect(legalTurns(initial)).toHaveLength(24);
    const action = { from: null, to: 0, remove: null };
    const next = morris.apply(initial, action).right!;
    expect(next.reserves).toEqual([8, 9]);
    expect(next.board[0]).toBe(0);
    expect(initial.board[0]).toBeNull();
    expect(next.side).toBe(1);
    expect(colours[next.side]).toBe('Onyx');
    expect(morris.describe(action, initial)).toBe('a7');
    expect(morris.apply(next, action).left).toBeTruthy();
    expect(morris.apply(next, { from: 0, to: 1, remove: null }).left).toBeTruthy();
});

it('requires exactly one unprotected victim even when two mills close', () => {
    const position: Position = { ...setup([1, 2, 6, 7], [8, 9, 10, 12]), reserves: [5, 5] };
    const capture = { from: null, to: 0, remove: 12 };
    expect(legalTurns(position).filter((turn) => turn.to === 0)).toEqual([capture]);
    expect(morris.apply(position, { ...capture, remove: null }).left).toBeTruthy();
    expect(morris.apply(position, { ...capture, remove: 8 }).left).toBeTruthy();
    const next = morris.apply(position, capture).right!;
    expect(next.board[12]).toBeNull();
    expect(next.board[0]).toBe(0);
    expect(next.side).toBe(1);
    expect(next.reserves).toEqual([4, 5]);
    expect(morris.describe(capture, position)).toBe('a7×f2');
});

it('slides only along connected edges without crossing the empty centre', () => {
    const position = setup([0, 9, 17, 20], [2, 8, 14, 19]);
    expect(legalTurns(position).filter((turn) => turn.from === 9).map((turn) => turn.to).sort((a, b) => a - b)).toEqual([1, 10]);
    expect(morris.apply(position, { from: 17, to: 21, remove: null }).left).toBeTruthy();
    expect(morris.apply(position, { from: null, to: 1, remove: null }).left).toBeTruthy();
    expect(morris.apply(position, { from: 0, to: 3, remove: null }).left).toBeTruthy();
    const move = { from: 0, to: 1, remove: 2 };
    const next = morris.apply(position, move).right!;
    expect(next.board[0]).toBeNull();
    expect(next.board[1]).toBe(0);
    expect(morris.describe(move, position)).toBe('a7–d7×g7');
});

it('flies at three, captures from a protected mill when forced and wins at two', () => {
    const position = setup([1, 9, 4], [8, 15, 14]);
    const capture = { from: 4, to: 17, remove: 15 };
    expect(legalTurns(position).filter((turn) => turn.from === 4 && turn.to === 17).map((turn) => turn.remove).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([
        8,
        14,
        15
    ]);
    const next = morris.apply(position, capture).right!;
    expect(next.result?.winner).toBe(0);
    expect(legalTurns(next)).toEqual([]);
});

it('wins by blocking all four corners', () => {
    const position = setup([1, 3, 5, 15], [0, 2, 4, 6]);
    expect(morris.apply(position, { from: 15, to: 7, remove: null }).right?.result?.winner).toBe(0);
});

it('draws on the third occurrence including the starting position', () => {
    let position = setup([0, 2, 4, 6], [8, 10, 12, 14]);
    for (let round = 1; round <= 2; round++) {
        for (const [from, to] of [[0, 1], [8, 9], [1, 0], [9, 8]]) {
            position = morris.apply(position, { from, to, remove: null }).right!;
        }
        expect(position.result?.winner).toBe(round === 2 ? 'draw' : undefined);
    }
});

it('draws on the hundredth quiet turn and clears history for captures', () => {
    const prior = Array.from({ length: 99 }, (_, i) => String(i));
    const position = { ...setup([0, 2, 4, 6], [8, 10, 12, 14]), prior };
    expect(morris.apply(position, { from: 0, to: 1, remove: null }).right?.result?.winner).toBe('draw');
    const mill = { ...setup([1, 9, 4], [8, 15, 14, 2]), prior };
    const next = morris.apply(mill, { from: 4, to: 17, remove: 2 }).right!;
    expect(next.prior).toEqual([]);
    expect(next.result).toBeUndefined();
});

it('switches to slides only after both players have placed all nine pieces', () => {
    let position = morris.initial();
    for (const to of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18]) {
        position = morris.apply(position, { from: null, to, remove: null }).right!;
    }
    expect(position.reserves).toEqual([0, 0]);
    expect(legalTurns(position)).toContainEqual({ from: 16, to: 17, remove: null });
    expect(legalTurns(position).some((turn) => turn.from === null)).toBe(false);
});
