import { expect, it } from 'vitest';

import { chooseTurn } from '../../src/reversi/choose-turn.ts';
import { reversi, type Position } from '../../src/reversi/reversi.ts';

const safeCorner: Position = { side: 0, board: { ...reversi.initial().board, b1: 1, c1: 0 } };

it('samples legal moves with the supplied random value', () => {
    expect(chooseTurn(reversi.initial(), 'Easy', 0)).toBe('d3');
    expect(chooseTurn(reversi.initial(), 'Easy', 0.99)).toBe('e6');
});

it('Beginner passes up a safe corner even when Easy samples it', () => {
    expect(chooseTurn(safeCorner, 'Easy', 0)).toBe('a1');
    const move = chooseTurn(safeCorner, 'Beginner', 0);
    expect(move).not.toBe('a1');
    expect(reversi.apply(safeCorner, move!).right).toBeDefined();
});

it.each(['Medium', 'Hard', 'Expert'] as const)('%s takes a safe corner', (level) => {
    expect(chooseTurn(safeCorner, level, 0.99)).toBe('a1');
});

it('forces a pass to win by 28 discs instead of 20 and stops when the board fills', () => {
    const ranks = ['W.BBBBBB', 'WWWWBBBB', 'WWWWBWBB', 'WWWWBWBB', 'WWBBBW.B', 'WBBWWBBB', 'WBWWWWBB', 'BBBBBBBB'];
    const board: Record<string, 0 | 1> = {};
    for (const [index, rank] of ranks.entries()) {
        for (const [file, piece] of [...rank].entries()) {
            if (piece !== '.') {
                board['abcdefgh'[file] + (index + 1)] = piece === 'B' ? 0 : 1;
            }
        }
    }
    const start: Position = { side: 0, board };
    expect(chooseTurn(start, 'Hard', 0)).toBe('g5');
    const next = reversi.apply(start, 'g5').right!;
    expect(next.passed).toBe(1);
    expect(chooseTurn(next, 'Hard', 0)).toBe('b1');
    const end = reversi.apply(next, 'b1').right!;
    expect(end.result?.reason).toBe('Black 46 – 18 White');
    expect(chooseTurn(end, 'Hard', 0)).toBeUndefined();
});
