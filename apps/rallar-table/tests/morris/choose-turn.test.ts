import { expect, it } from 'vitest';

import { chooseTurn } from '../../src/morris/choose-turn.ts';
import { morris, type Position } from '../../src/morris/morris.ts';

it('samples legal placements on Easy', () => {
    expect(chooseTurn(morris.initial(), 'Easy', 0)).toEqual({ from: null, to: 0, remove: null });
    expect(chooseTurn(morris.initial(), 'Easy', 0.99)).toEqual({ from: null, to: 23, remove: null });
});

it.each(['Medium', 'Hard'] as const)('flies to win on %s', (level) => {
    const position: Position = {
        ...morris.initial(),
        reserves: [0, 0],
        board: Array.from({ length: 24 }, (_, i) => [1, 9, 4].includes(i) ? 0 : [8, 15, 14].includes(i) ? 1 : null)
    };
    const move = chooseTurn(position, level, 0);
    expect(move?.to).toBe(17);
    expect(move?.from).toBe(4);
    expect([8, 15, 14]).toContain(move?.remove);
});

it('blocks an immediate mill on Hard', () => {
    let position = morris.initial();
    for (const to of [4, 0, 13, 1]) {
        position = morris.apply(position, { from: null, to, remove: null }).right!;
    }
    expect(chooseTurn(position, 'Hard', 0)?.to).toBe(2);
});
