import { computeRoomMoveListResult } from '@shared/api/room-move-lists/compute-room-move-list-result.ts';
import { decodeRoomMoveListChange, decodeRoomMoveListOutcome } from '@shared/api/room-move-lists/room-move-list-change.ts';
import { decodeRoomMoveListRead, type RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import type { RallarMatchTrust } from '@shared/rallar-match/types.ts';
import { describe, expect, expectTypeOf, it } from 'vitest';

const seats = [{ seat: 1, principalId: 'ada' }, { seat: 2, principalId: 'ben' }];
const list = { listId: 'list-1', rulesId: 'rules@1', seats, openedAtEpochMs: 1, lastNumber: 3, result: null };

function move(number: number) {
    return { number, seat: 1, acceptedAtEpochMs: 2, value: null };
}

describe('the result of the seats\' reports', () => {
    const [ada, ben] = [{ seat: 1, value: { winner: 1, points: [1, 0] } }, { seat: 2, value: { points: [1, 0], winner: 1 } }];

    it.each(
        [
            ['no report', [], null],
            ['one of two seats', [ada], { status: 'unconfirmed', trust: 'player-reported' }],
            ['equal JSON from every seat', [ada, ben], { status: 'agreed', trust: 'player-agreed' }],
            ['different JSON', [ada, { seat: 2, value: { winner: 2 } }], { status: 'disputed', trust: 'player-reported' }]
        ] as const
    )('for %s', (_name, reports, expected) => {
        expect(computeRoomMoveListResult({ seats, lastNumber: 3, reports }))
            .toEqual(expected && { ...expected, lastNumber: 3, reports });
    });

    it.each([[1, 1], [2, 2], [3, 2], [4, 3], [5, 3], [6, 4], [32, 17]])('with %i seats it takes %i equal reports to agree', (count, needed) => {
        const many = Array.from({ length: count }, (_, index) => ({ seat: index + 1, principalId: `player-${index + 1}` }));
        const statuses = many.map((_, index) => {
            const reports = many.slice(0, index + 1).map(({ seat }) => ({ seat, value: 'a draw' }));
            return computeRoomMoveListResult({ seats: many, lastNumber: 3, reports })?.status;
        });
        expect(statuses.indexOf('agreed') + 1).toBe(needed);
        expect(statuses.slice(needed - 1).every((status) => status === 'agreed')).toBe(true);
    });

    it('is disputed as soon as two of three seats differ', () => {
        const three = [...seats, { seat: 3, principalId: 'cy' }];
        expect(computeRoomMoveListResult({ seats: three, lastNumber: 3, reports: [ada, { seat: 3, value: 0 }] })?.status).toBe('disputed');
    });

    it('never carries a trust value that a match result can hold', () => {
        expectTypeOf<Extract<RoomMoveList.Result['trust'], RallarMatchTrust>>().toEqualTypeOf<never>();
        const result = { status: 'agreed', trust: 'server-validated', lastNumber: 3, reports: [ada, ben] };
        expect(() => decodeRoomMoveListOutcome({ status: 'reported', result })).toThrow(/trust/i);
        expect(() => decodeRoomMoveListOutcome({ status: 'reported', result: { ...result, status: 'disputed', trust: 'player-agreed' } })).toThrow(/trust/i);
    });
});

it('accepts a page of consecutive moves and refuses a gap, moves past the end and moves without a list', () => {
    const page = { list, moves: [move(2), move(3)] };
    expect(decodeRoomMoveListRead(page)).toEqual(page);
    expect(decodeRoomMoveListRead({ list: null, moves: [] })).toEqual({ list: null, moves: [] });
    for (const moves of [[move(1), move(3)], [move(3), move(4)]]) {
        expect(() => decodeRoomMoveListRead({ list, moves })).toThrow();
    }
    expect(() => decodeRoomMoveListRead({ list: null, moves: [move(1)] })).toThrow();
});

it.each(
    [
        ['an unknown action', { action: 'judge', listId: 'list-1' }],
        ['a caller that names the seats', { action: 'open', listId: 'list-1', rulesId: 'rules@1', seats }],
        ['an id with a space', { action: 'open', listId: 'list 1', rulesId: 'rules@1' }],
        ['a caller that names its seat', { action: 'append', listId: 'list-1', expectedNumber: 1, value: 0, seat: 2 }],
        ['move number zero', { action: 'append', listId: 'list-1', expectedNumber: 0, value: 0 }],
        ['a move without a value', { action: 'append', listId: 'list-1', expectedNumber: 1 }],
        ['a value that is not JSON', { action: 'append', listId: 'list-1', expectedNumber: 1, value: { x: Infinity } }],
        ['a negative last number', { action: 'report', listId: 'list-1', lastNumber: -1, value: 0 }]
    ] as const
)('refuses %s', (_name, change) => {
    expect(() => decodeRoomMoveListChange(change)).toThrow();
});
