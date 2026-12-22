import { expect, it } from 'vitest';

import { isAction, isPosition } from '../../src/reversi/is-position.ts';
import { reversi } from '../../src/reversi/reversi.ts';

it('admits board coordinates and rejects malformed actions and impossible positions', () => {
    expect(isAction('a8')).toBe(true);
    for (const action of ['i1', 'a0', 'h9', 'a11', ['c4'], 0]) {
        expect(isAction(action)).toBe(false);
    }
    const start = reversi.initial();
    expect(isPosition(start)).toBe(true);
    for (
        const invalid of [{ side: 2 }, { board: {} }, { board: { ...start.board, i1: 1 } }, { board: { ...start.board, e4: 2 } }, { passed: 1 }, {
            result: { winner: 1, reason: 'win' }
        }]
    ) {
        expect(isPosition({ ...start, ...invalid })).toBe(false);
    }
});
it('requires the terminal winner and score to agree with the board', () => {
    const end = reversi.apply({ side: 1, board: { d4: 0, e4: 1, d5: 1, e5: 1 } }, 'c4').right!;
    expect(isPosition(end)).toBe(true);
    expect(isPosition({ ...end, result: undefined })).toBe(false);
    expect(isPosition({ ...end, result: { ...end.result, winner: 0 } })).toBe(false);
    expect(isPosition({ ...end, result: { ...end.result, reason: 'Black 3 – 2 White' } })).toBe(false);
});
