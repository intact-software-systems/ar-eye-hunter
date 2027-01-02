import { expect, it } from 'vitest';

import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import { computeCourtRanks, nextCourtMove } from '../../src/game-night/destination/court-result.ts';

function list(...entries: readonly (readonly [number, string])[]): RoomMoveList.Move[] {
    return entries.map(([seat, value], index) => ({ seat, value, number: index + 1, acceptedAtEpochMs: 1 }));
}

it('posts the referee round once, then only the outcome relative to the seated player', () => {
    const match = { id: 'round', result: { winner: 0, reason: 'Four' } } as const;
    expect(nextCourtMove([], { player: 2, side: 0, refusal: null }, match)).toBe('round');
    const opening = list([1, 'round']);
    expect(nextCourtMove(opening, { player: 2, side: 0, refusal: null }, match)).toBe('won');
    expect(nextCourtMove(opening, { player: 1, side: 1, refusal: null }, match)).toBe('lost');
    expect(nextCourtMove(opening, { player: 1, side: 1, refusal: null }, { id: 'round' })).toBeNull();
    expect(nextCourtMove(list([2, 'round'], [2, 'won']), { player: 2, side: 0, refusal: null }, match)).toBeNull();
    expect(nextCourtMove(list([1, 'another']), { player: 2, side: 0, refusal: null }, match)).toBeNull();
});

it('ranks only complementary outcomes from distinct seats, in list order', () => {
    expect(computeCourtRanks(list([1, 'round'], [2, 'won'], [1, 'lost']))).toEqual([2, 1]);
    expect(computeCourtRanks(list([2, 'round'], [2, 'lost'], [1, 'won']))).toEqual([1, 2]);
    expect(computeCourtRanks(list([2, 'round'], [1, 'draw'], [2, 'draw']))).toEqual([1, 1]);
    expect(computeCourtRanks(list([1, 'round'], [2, 'won']))).toBeNull();
    expect(computeCourtRanks(list([1, 'round'], [2, 'won'], [2, 'lost']))).toBeNull();
    expect(computeCourtRanks(list([1, 'round'], [2, 'won'], [1, 'won']))).toBeNull();
    expect(computeCourtRanks(list([1, 'round'], [2, 'draw'], [1, 'lost']))).toBeNull();
});

it('stops after a final refusal but posts the second finish after a numbering conflict', () => {
    const match = { id: 'round', result: { winner: 0, reason: 'Four' } } as const;
    const player = { player: 2, side: 0 } as const;
    expect(nextCourtMove([], { ...player, refusal: 'not-seated' }, match)).toBeNull();
    const firstFinish = list([1, 'round'], [1, 'lost']);
    expect(nextCourtMove(firstFinish, { ...player, refusal: 'move-limit' }, match)).toBeNull();
    expect(nextCourtMove(firstFinish, { ...player, refusal: 'number-conflict' }, match)).toBe('won');
});
