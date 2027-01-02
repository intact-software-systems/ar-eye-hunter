import { expect, it } from 'vitest';

import { chooseTurn } from '../src/mancala/choose-turn.ts';
import { isAction, isPosition } from '../src/mancala/is-position.ts';
import {
    legalTurns,
    mancala,
    type Position
} from '../src/mancala/mancala.ts';

it('starts with four in each pit, grants a store bonus and rejects empty, opposing and store choices', () => {
    const initial = mancala.initial();
    const next = mancala.apply(initial, 2).right!;
    expect(initial.board).toEqual([4, 4, 4, 4, 4, 4, 0, 4, 4, 4, 4, 4, 4, 0]);
    expect(next).toEqual({ side: 0, board: [4, 4, 0, 5, 5, 5, 1, 4, 4, 4, 4, 4, 4, 0] });
    expect(legalTurns(next)).toEqual([0, 1, 3, 4, 5]);
    for (const pit of [2, 6, 7, 13, -1, 0.5]) {
        expect(mancala.apply(next, pit).left).toBeDefined();
    }
});

it('sows around both rows, skipping only the opponent store', () => {
    const start = { side: 1, board: [3, 2, 2, 1, 2, 4, 8, 2, 1, 2, 1, 2, 10, 8] } as const;
    expect(mancala.apply(start, 12).right).toEqual({ side: 0, board: [4, 3, 3, 2, 3, 5, 8, 3, 2, 3, 1, 2, 0, 9] });
});

it('captures the last seed and its opposite only if the opposite contains seeds', () => {
    const start = { side: 0, board: [2, 3, 0, 0, 1, 0, 12, 0, 3, 3, 4, 2, 1, 17] } as const;
    expect(mancala.apply(start, 0).right?.board).toEqual([0, 4, 0, 0, 1, 0, 17, 0, 3, 3, 0, 2, 1, 17]);
    expect(mancala.apply(start, 4).right?.board).toEqual([2, 3, 0, 0, 0, 1, 12, 0, 3, 3, 4, 2, 1, 17]);
});

it('sweeps the other row even on a potential bonus turn, ending in a tie', () => {
    const start = { side: 1, board: [3, 0, 0, 0, 0, 4, 17, 0, 0, 0, 0, 0, 1, 23] } as const;
    const end = mancala.apply(start, 12).right!;
    expect(end.board).toEqual([0, 0, 0, 0, 0, 0, 24, 0, 0, 0, 0, 0, 0, 24]);
    expect(end.result?.winner).toBe('draw');
    expect(legalTurns(end)).toEqual([]);
});

it('accepts only actual pits and positions matching the canonical move list', () => {
    expect([0, 6, 7, 13, '1', 1.5].map(isAction)).toEqual([true, false, true, false, false, false]);
    const position = mancala.apply(mancala.initial(), 2).right!;
    expect(isPosition(position, ['Pit 3'])).toBe(true);
    expect(isPosition(position, ['Pit 03'])).toBe(false);
    expect(isPosition(position, ['Pit 3', 'Pit 3'])).toBe(false);
    expect(isPosition({ ...position, side: 1 }, ['Pit 3'])).toBe(false);
    expect(isPosition(position, ['Pit 1'])).toBe(false);
    expect(isPosition({ ...position, result: { winner: 0, reason: 'Win' } }, ['Pit 3'])).toBe(false);
});

it.each(
    [
        { side: 0, board: [1, 2, 6, 6, 6, 2, 1, 0, 0, 1, 7, 7, 7, 2] },
        { side: 1, board: [5, 5, 0, 1, 2, 7, 3, 7, 0, 6, 5, 5, 0, 2] }
    ] as const
)('offers distinct legal choices at both ends of the range for seat $side', (position) => {
    for (const [level, adjacent] of [['Beginner', 'Easy'], ['Expert', 'Hard']] as const) {
        const pit = chooseTurn(position, level, 0.9);
        expect(legalTurns(position)).toContain(pit);
        expect(pit).not.toBe(chooseTurn(position, adjacent, 0.9));
    }
});

it.each(['Beginner', 'Easy', 'Medium', 'Hard', 'Expert'] as const)('finishes a %s game with both seats preserving all 48 seeds', (level) => {
    let position: Position = mancala.initial();
    for (let turn = 0; turn < 200 && !position.result; turn++) {
        const pit = chooseTurn(position, level, 0.37)!;
        position = mancala.apply(position, pit).right!;
        expect(position.board.reduce((a, b) => a + b, 0)).toBe(48);
    }
    const difference = position.board[6] - position.board[13];
    expect(position.result?.winner).toBe(difference === 0 ? 'draw' : difference > 0 ? 0 : 1);
    expect(chooseTurn(position, level, 0)).toBeUndefined();
});
