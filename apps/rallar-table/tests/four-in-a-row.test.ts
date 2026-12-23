import { expect, it } from 'vitest';

import { chooseTurn } from '../src/four-in-a-row/choose-turn.ts';
import {
    fourInARow,
    legalColumns,
    winningLine
} from '../src/four-in-a-row/four-in-a-row.ts';
import { isAction, isPosition } from '../src/four-in-a-row/is-position.ts';
import { createMatch, playTurn } from '../src/table-match.ts';

function drop(moves: string) {
    let match = createMatch(fourInARow, 'rack');
    for (const [revision, column] of [...moves].entries()) {
        match = playTurn(fourInARow, match, { id: 'rack', seat: revision % 2 === 0 ? 0 : 1, revision, action: Number(column) });
        expect(match.revision).toBe(revision + 1);
        expect(isPosition(match.position, match.history)).toBe(true);
    }
    return match;
}

it('stacks six discs and rejects overflow without consuming a turn', () => {
    const full = drop('333333');
    expect(full.position.columns[3]).toEqual([0, 1, 0, 1, 0, 1]);
    expect(full.history).toEqual(Array(6).fill('4'));
    expect(legalColumns(full.position).toSorted()).toEqual([0, 1, 2, 4, 5, 6]);
    expect(playTurn(fourInARow, full, { id: 'rack', seat: 0, revision: 6, action: 3 })).toBe(full);
});

it.each(['0101010', '0616253', '0112422353633', '6554244313033'])('finds a winning line and stops play after %s', (moves) => {
    const { position } = drop(moves);
    expect(position.result?.winner).toBe(0);
    expect(winningLine(position)).toHaveLength(4);
    expect(legalColumns(position)).toEqual([]);
    expect(fourInARow.apply(position, 2).left).toBeDefined();
});

it('scores the last drop before declaring a draw', () => {
    expect(drop('203406450015231033310235626256111656445442').result?.winner).toBe(1);
    expect(drop('342213236153665165335610651521020040404424').result?.winner).toBe('draw');
});

it('rejects foreign actions, floating discs, wrong dimensions, side and result', () => {
    const start = fourInARow.initial();
    expect(isPosition(start, [])).toBe(true);
    expect(isAction(0)).toBe(true);
    for (const bad of [7, -1, 0.5, NaN, '0', null, {}]) {
        expect(isAction(bad)).toBe(false);
    }
    const { position, history } = drop('0101010');
    expect(isPosition({ ...position, result: undefined }, history)).toBe(false);
    expect(isPosition({ ...position, result: { ...position.result, winner: 1 } }, history)).toBe(false);
    expect(isPosition(position, [...history, '2'])).toBe(false);
    expect(isPosition(position, ['01', ...history.slice(1)])).toBe(false);
    for (
        const bad of [
            null,
            {},
            { ...start, side: 1 },
            { ...start, columns: [] },
            ...[[null, 0], [0, 1, 0, 1, 0, 1, 0], [2], [1]].map((column) => ({ ...start, columns: [column, [], [], [], [], [], []] })),
            { ...start, result: position.result }
        ]
    ) {
        expect(isPosition(bad, [])).toBe(false);
    }
});

it('rejects impossible stacks even when counts and the top disc agree', () => {
    expect(isPosition({ side: 0, columns: [[1, 0], [], [], [], [], [], []] }, ['1', '1'])).toBe(false);
    expect(isPosition({ side: 0, columns: [[0, 0, 1, 1], [], [], [], [], [], []] }, ['1', '1', '1', '1'])).toBe(false);
});

it('samples legal columns and stops on a win', () => {
    expect(chooseTurn(drop('333333').position, 'Easy', 0)).not.toBe(3);
    expect(chooseTurn(drop('0101010').position, 'Hard', 0)).toBeUndefined();
});

it('passes up an immediate win on Beginner even when Easy samples it', () => {
    const { position } = drop('010101');
    expect(chooseTurn(position, 'Easy', 0.75)).toBe(0);
    expect([1, 2, 3, 4, 5, 6]).toContain(chooseTurn(position, 'Beginner', 0.75));
});

it.each(['Medium', 'Hard', 'Expert'] as const)('wins and blocks forced threats at %s', (level) => {
    expect(chooseTurn(drop('010101').position, level, 0.9)).toBe(0);
    expect(chooseTurn(drop('01010').position, level, 0.9)).toBe(0);
    expect(chooseTurn(drop('2036').position, level, 0.9)).toBe(4);
});

it('sees the only forced win five drops ahead on Hard', () => {
    const { position } = drop('64160400061002');
    expect(chooseTurn(position, 'Hard', 0)).toBe(1);
});

it('finds the only forced win on Expert when the other two columns draw or lose', () => {
    const { position } = drop('353351561531511153000243006064');
    expect(chooseTurn(position, 'Expert', 0)).toBe(6);
});
