import { expect, it } from 'vitest';

import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import type { Difficulty } from '../../src/computer-match.tsx';
import { chooseTurn } from '../../src/morris/choose-turn.ts';
import { morris, type Position } from '../../src/morris/morris.ts';
import type { Seat } from '../../src/table-match.ts';
import { compareSeats } from '../compare-seats.ts';

it('samples legal placements on Easy', () => {
    expect(chooseTurn(morris.initial(), 'Easy', 0)).toEqual({ from: null, to: 0, remove: null });
    expect(chooseTurn(morris.initial(), 'Easy', 0.99)).toEqual({ from: null, to: 23, remove: null });
});

it('blocks an immediate mill on Hard', () => {
    let position = morris.initial();
    for (const to of [4, 0, 13, 1]) {
        position = morris.apply(position, { from: null, to, remove: null }).right!;
    }
    expect(chooseTurn(position, 'Hard', 0)?.to).toBe(2);
});

it.each([0, 1] as const)('offers a weaker flight on Beginner and wins with a complete mill for seat %i', (side) => {
    const position = movement(side, [1, 9, 4], [8, 15, 14]);
    const beginner = chooseTurn(position, 'Beginner', 0);
    expect(beginner).not.toEqual(chooseTurn(position, 'Easy', 0));
    expect(morris.apply(position, beginner!).right).toMatchObject({ side: 1 - side });
    expect(beginner?.remove).toBeNull();

    for (const level of ['Medium', 'Hard', 'Expert'] as const) {
        const move = chooseTurn(position, level, 0);
        expect(move?.to).toBe(17);
        expect(move?.from).toBe(4);
        expect([8, 15, 14]).toContain(move?.remove);
        const end = morris.apply(position, move!).right!;
        expect(end.result?.winner).toBe(side);
        expect(chooseTurn(end, level, 0)).toBeUndefined();
    }
});

it.each([0, 1] as const)('closes a mill missed by Hard and removes an exposed piece for seat %i', (side) => {
    const position = movement(side, [5, 8, 9, 10, 11, 12, 14, 15], [1, 3, 6, 16, 23]);
    const expert = chooseTurn(position, 'Expert', 0);
    expect(expert).not.toEqual(chooseTurn(position, 'Hard', 0));
    expect(expert?.remove).toEqual(expect.any(Number));
    const next = morris.apply(position, expert!).right!;
    expect(next.side).toBe(1 - side);
    expect(next.board[expert!.remove!]).toBeNull();
});

it.each([0, 1] as const)('takes the only free edge at both extremes for seat %i', (side) => {
    const position = movement(side, [0, 2, 4, 8], [1, 3, 5, 7, 9]);
    for (const level of ['Beginner', 'Expert'] as const) {
        expect(chooseTurn(position, level, 0.5)).toEqual({ from: 8, to: 15, remove: null });
    }
});

it('Easy outperforms Beginner after paired placements', () => {
    compareSeats('Easy', 'Beginner', { pairs: 16, play: playGame });
});

it.each(
    [
        { seed: 1, ivory: 'Expert', onyx: 'Hard', winner: 0 },
        { seed: 1, ivory: 'Hard', onyx: 'Expert', winner: 'draw' },
        { seed: 2, ivory: 'Expert', onyx: 'Hard', winner: 0 },
        { seed: 2, ivory: 'Hard', onyx: 'Expert', winner: 0 }
    ] as const
)('$ivory vs $onyx after placements from seed $seed yields $winner', ({ seed, ivory, onyx, winner }) => {
    expect(playGame(seed, [ivory, onyx])).toBe(winner);
});

function movement(side: Seat, own: number[], other: number[]): Position {
    const rival = side === 0 ? 1 : 0;
    return {
        ...morris.initial(),
        side,
        board: Array.from({ length: 24 }, (_, i) => own.includes(i) ? side : other.includes(i) ? rival : null),
        reserves: [0, 0]
    };
}

function playGame(seed: number, levels: readonly [Difficulty, Difficulty]) {
    const random = createSeededRandom(seed);
    let position = morris.initial();
    // Eighteen placements and at most twelve non-terminal captures separate runs of up to 100 quiet slides.
    for (let turn = 0; !position.result && turn < 1318; turn++) {
        const level = turn < 18 ? 'Easy' : levels[position.side];
        const action = chooseTurn(position, level, random());
        const next = action && morris.apply(position, action).right;
        if (!next) {
            throw new Error(level + ' illegal turn ' + turn + ' seed ' + seed);
        }
        if (next.result && turn < 19) {
            throw new Error('Game ended before both seats moved for seed ' + seed);
        }
        position = next;
    }
    if (!position.result) {
        throw new Error('Unfinished game for seed ' + seed);
    }
    return position.result.winner;
}
