import { expect, it } from 'vitest';

import { isAction, isPosition } from '../../src/morris/is-position.ts';
import { morris } from '../../src/morris/morris.ts';

it('requires complete action fields and points on the board', () => {
    expect(isAction({ from: null, to: 23, remove: 0 })).toBe(true);
    expect(isAction({ from: 12, to: 0, remove: null })).toBe(true);
    expect(isAction({ from: null, to: 1 })).toBe(false);
    expect(isAction({ from: -1, to: 1, remove: null })).toBe(false);
    expect(isAction({ from: null, to: 24, remove: null })).toBe(false);
    expect(isAction({ from: null, to: 0, remove: 1.5 })).toBe(false);
});

it('rejects malformed snapshots and impossible piece counts', () => {
    const position = morris.initial();
    expect(isPosition(JSON.parse(JSON.stringify(position)))).toBe(true);
    expect(isPosition({ ...position, board: [] })).toBe(false);
    expect(isPosition({ ...position, board: position.board.with(0, 0) })).toBe(false);
    expect(isPosition({ ...position, board: [2, ...position.board.slice(1)] })).toBe(false);
    expect(isPosition({ ...position, reserves: [9, -1] })).toBe(false);
    expect(isPosition({ ...position, side: 1 })).toBe(false);
    expect(isPosition({ ...position, prior: ['bad'] })).toBe(false);
    expect(isPosition({ ...position, result: { winner: 7, reason: 'win' } })).toBe(false);
});
