import { expect, it } from 'vitest';

import {
    applyTurn,
    createPosition,
    legalTurns,
    preview,
    type Board,
    type Position
} from '../../src/checkers/checkers.ts';
import { chooseTurn } from '../../src/checkers/choose-turn.ts';

function play(position: Position, path: string) {
    const result = applyTurn(position, path.split(' '));
    if (!result.right) {
        throw Error(result.left);
    }
    return result.right;
}

const chain: Board = { a1: 'red', c3: 'red', d4: 'ivory', f6: 'ivory' };
it('forces complete jumps and previews removals without consuming a turn', () => {
    const start = createPosition(chain);
    expect(legalTurns(start)).toEqual([['c3', 'e5', 'g7']]);
    expect(applyTurn(start, ['a1', 'b2']).left).toBeTruthy();
    expect(applyTurn(start, ['c3', 'e5']).left).toBeTruthy();
    expect(preview(start, ['c3', 'e5'])).toEqual({ board: { a1: 'red', e5: 'red', f6: 'ivory' }, next: ['g7'] });
    expect(play(start, 'c3 e5 g7')).toMatchObject({ board: { a1: 'red', g7: 'red' }, side: 1, result: { winner: 0 } });
    expect(start.board).toEqual(chain);
});

it('allows either branch, even a shorter capture', () => {
    expect(legalTurns(createPosition({ ...chain, b4: 'ivory' }))).toEqual([['c3', 'a5'], ['c3', 'e5', 'g7']]);
});

it('stops on promotion and allows kings to jump back', () => {
    const start = createPosition({ b6: 'red', c7: 'ivory', e7: 'ivory' });
    expect(play(start, 'b6 d8').board).toEqual({ d8: 'redKing', e7: 'ivory' });
    expect(legalTurns(createPosition({ d8: 'redKing', e7: 'ivory' }))).toEqual([['d8', 'f6']]);
});

it('wins by blocking the last piece, and names the blocked colour to both players', () => {
    const blocked = { winner: 0, reason: 'Ivory has no legal moves.' };
    expect(play(createPosition({ a1: 'red', a3: 'ivory', c1: 'red' }), 'a1 b2').result).toEqual(blocked);
    expect(createPosition({ b2: 'red', a3: 'ivory', c1: 'red' }, 1).result).toEqual(blocked);
    expect(play(createPosition({ h8: 'ivory', h6: 'red', f8: 'ivory' }, 1), 'h8 g7').result).toEqual({
        winner: 1,
        reason: 'Red has no legal moves.'
    });
});

it('draws at three occurrences and at 80 quiet king turns', () => {
    const start = createPosition({ a1: 'redKing', h8: 'ivoryKing' });
    const cycle = ['a1 b2', 'h8 g7', 'b2 a1', 'g7 h8'];
    const second = cycle.reduce(play, start);
    expect(second.result).toBeUndefined();
    expect(cycle.reduce(play, second).result?.winner).toBe('draw');
    expect(play({ ...start, quiet: 79 }, 'a1 b2').result?.winner).toBe('draw');
    expect(play({ ...createPosition({ a1: 'red', h8: 'ivory' }), quiet: 79 }, 'a1 b2').quiet).toBe(0);
});

it.each(['Beginner', 'Easy', 'Medium', 'Hard', 'Expert'] as const)('chooses a complete capture on %s', (level) => {
    const position = createPosition({ ...chain, b4: 'ivory' });
    expect(chooseTurn(position, level, 0.8)).toEqual(level === 'Beginner' ? ['c3', 'a5'] : ['c3', 'e5', 'g7']);
});

it('starts on the dark squares with twelve pieces per side and seven legal red turns', () => {
    const start = createPosition();
    expect(Object.values(start.board).filter((piece) => piece === 'red')).toHaveLength(12);
    expect(Object.values(start.board).filter((piece) => piece === 'ivory')).toHaveLength(12);
    expect(legalTurns(start)).toHaveLength(7);
    expect(preview(start, []).next).toEqual(['a3', 'c3', 'e3', 'g3']);
    expect(preview(start, ['h8'])).toEqual({ board: start.board, next: [] });
    expect(start.side).toBe(0);
});

it('rejects trailing squares and commits neither an illegal turn nor a finished match', () => {
    const start = createPosition(chain);
    expect(applyTurn(start, ['c3', 'e5', 'g7', 'h8']).left).toBeTruthy();
    const finished = play(start, 'c3 e5 g7');
    expect(legalTurns(finished)).toEqual([]);
    expect(applyTurn(finished, ['a1', 'b2']).left).toBeTruthy();
    expect(start.quiet).toBe(0);
});

it('supports forward ivory movement and crowns ivory only at rank one', () => {
    const start = createPosition({ a1: 'red', e3: 'ivory', d2: 'red' }, 1);
    expect(legalTurns(start)).toEqual([['e3', 'c1']]);
    expect(play(start, 'e3 c1').board).toEqual({ a1: 'red', c1: 'ivoryKing' });
});
