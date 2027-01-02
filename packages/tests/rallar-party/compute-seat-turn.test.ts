import { expect, it } from 'vitest';

import { computeSeatTurn } from '../../../apps/rallar-party/src/compute-seat-turn.ts';

const turns = (awaitedSeats: readonly number[]) => awaitedSeats.map((seat) => computeSeatTurn({ from: 50_000, awaitedSeats, seat }) - 50_000);

it('lets the first awaited seat send at once and every other one after a pause of its own', () => {
    expect(turns([1, 2, 3, 4, 5, 6])).toEqual([0, 1_400, 2_100, 2_800, 3_500, 4_200]);
});

it('moves the next seat up once the one before it was heard', () => {
    expect(turns([2, 3, 6])).toEqual([0, 2_100, 4_200]);
    expect(turns([6])).toEqual([0]);
});
