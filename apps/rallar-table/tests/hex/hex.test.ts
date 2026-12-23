import { expect, it } from 'vitest';

import {
    hex,
    isSwapAvailable,
    winningPath,
    type Action
} from '../../src/hex/hex.ts';
import { createMatch, playTurn } from '../../src/table-match.ts';

it('swaps D6 to F4 as one Blue turn and leaves the original position intact', () => {
    const start = createMatch(hex, 'game');
    expect(start.position.side).toBe(0);
    expect(isSwapAvailable(start.position)).toBe(false);
    expect(hex.apply(start.position, 'swap').left).toBeDefined();

    const opening = playTurn(hex, start, { id: 'game', revision: 0, seat: 0, action: 58 });
    expect(opening.position.side).toBe(1);
    expect(isSwapAvailable(opening.position)).toBe(true);
    const swap = playTurn(hex, opening, { id: 'game', revision: 1, seat: 1, action: 'swap' });
    const empty = Array(121).fill(null);
    expect(start.position.board).toEqual(empty);
    expect(opening.position.board).toEqual(empty.with(58, 0));
    expect(swap.position.board).toEqual(empty.with(38, 1));
    expect(swap.history).toEqual(['D6', 'Swap D6 → F4']);
    expect(swap.revision).toBe(2);
    expect(swap.position.side).toBe(0);
    expect(isSwapAvailable(swap.position)).toBe(false);
    expect(hex.apply(swap.position, 'swap').left).toBeDefined();
    expect(hex.apply(play([58, 'swap', 58]), 'swap').left).toBeDefined();
});

it('recolours a diagonal opening in place and closes the swap option after a normal reply', () => {
    const diagonal = play([60, 'swap']);
    expect(diagonal.board).toEqual(Array(121).fill(null).with(60, 1));
    const declined = play([60, 120, 0]);
    expect(declined.board).toEqual(Array(121).fill(null).with(60, 0).with(120, 1).with(0, 0));
    expect(isSwapAvailable(declined)).toBe(false);
    expect(hex.apply(declined, 'swap').left).toBeDefined();
});

it('rejects occupied cells and invalid indices without changing the board', () => {
    const position = play([0]);
    for (const action of [0, -1, 121, 2.5, NaN, Infinity]) {
        expect(hex.apply(position, action).left).toBeDefined();
    }
    expect(position.board).toEqual(Array(121).fill(null).with(0, 0));
});

it('connects Blue from left to right across two bends and excludes branches from the chain', () => {
    const position = play([110, 55, 111, 56, 112, 57, 113, 58, 114, 48, 115, 49, 116, 50, 117, 40, 118, 41, 119, 42, 99, 68, 100, 43]);
    expect(position.result?.winner).toBe(1);
    expect(winningPath(position)).toEqual([55, 56, 57, 58, 48, 49, 50, 40, 41, 42, 43]);
    expect(hex.apply(position, 0).left).toBeDefined();
});

it('does not join K1 to A2 or bridge a Red gap on a down-right diagonal', () => {
    const position = play([3, 10, 14, 11, 25, 5, 36, 6, 47, 7, 59, 8, 70, 9, 81, 16, 92, 17, 103, 18, 114, 19]);
    expect(position.result).toBeUndefined();
    expect(winningPath(position)).toEqual([]);
});

it('decides a legal full board when Red completes the K1 to A11 diagonal on the final turn', () => {
    const moves = Array.from({ length: 121 }, (_, index) => index);
    moves[60] = 120;
    moves[120] = 60;
    const position = play(moves);
    expect(position.board).toEqual(Array.from({ length: 121 }, (_, index) => index % 2));
    expect(position.result?.winner).toBe(0);
    expect(winningPath(position)).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110]);
});

function play(actions: readonly Action[]) {
    let position = hex.initial();
    for (const action of actions) {
        const next = hex.apply(position, action);
        expect(next.left, String(action)).toBeUndefined();
        position = next.right!;
    }
    return position;
}
