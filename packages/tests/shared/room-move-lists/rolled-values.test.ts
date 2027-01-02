import {
    computeRoomMoveListChange,
    type ComputedRoomMoveListChange
} from '@shared/api/room-move-lists/compute-room-move-list-change.ts';
import {
    decodeRoomMoveListChange,
    decodeRoomMoveListOutcome,
    type RoomMoveListChange
} from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveListRecord } from '@shared/api/room-move-lists/room-move-list-record.ts';
import { decodeRoomMove, ROOM_MOVE_LIST_LIMITS } from '@shared/api/room-move-lists/room-move-list.ts';
import { computeRolledValues } from '@shared/api/room-move-lists/room-roll.ts';
import type { RoomHiddenState } from '@shared/api/room-move-lists/room-shares.ts';
import { describe, expect, it } from 'vitest';

import { createGroupSnapshotFixture } from '../../shared-web/authoritative-group-fixtures.ts';

const roomRef = { applicationId: 'app', workspaceId: 'default', groupId: 'room' };
const snapshot = createGroupSnapshotFixture({ ...roomRef, sessionIds: ['ada', 'ben'] });
const TWO_DICE = { dice: 2, sides: 6 };
const append = { action: 'append', listId: 'list-1', expectedNumber: 1, value: 'go' } as const;
const list: RoomMoveListRecord = {
    roomRef,
    listId: 'list-1',
    rulesId: 'rules@1',
    seats: [{ seat: 1, principalId: 'ada' }, { seat: 2, principalId: 'ben' }],
    openedAtEpochMs: 1,
    lastNumber: 0,
    listBytes: 0,
    reports: []
};

interface RolledInput {
    readonly change?: Partial<RoomMoveListChange.Append>;
    readonly hidden?: Partial<RoomHiddenState> | null;
    readonly record?: RoomMoveListRecord;
}

function computeRolled({ change = {}, hidden = {}, record = list }: RolledInput = {}): ComputedRoomMoveListChange {
    return computeRoomMoveListChange(
        { snapshot, nowEpochMs: 7, list: record, hidden: hidden && { shuffled: null, rolled: [3, 5], shares: null, ...hidden } },
        { roomRef, principalId: 'ada', sessionId: 'ada' },
        { ...append, roll: TWO_DICE, ...change }
    );
}

function refused(code: RoomMoveListChange.Refusal) {
    return { outcome: { status: 'refused', code }, write: null };
}

describe('a move that asks for a roll', () => {
    const move = { number: 1, seat: 1, acceptedAtEpochMs: 7, value: 'go', roll: TWO_DICE, rolled: [3, 5] };

    it('carries what was asked and the values drawn for it', () => {
        expect(computeRolled().outcome).toStrictEqual({ status: 'appended', move });
        expect(computeRolled().write?.move).toStrictEqual(move);
        expect(decodeRoomMoveListOutcome({ status: 'appended', move })).toStrictEqual({ status: 'appended', move });
    });

    it('may alert seats, which stay out of the entry', () => {
        expect(computeRolled({ change: { alertSeats: [2] } }).outcome).toStrictEqual({ status: 'appended', move });
        expect(computeRolled({ change: { alertSeats: [1] } })).toEqual(refused('alert-seat-invalid'));
    });

    it('may also prove something about its seat’s share and take from a pile, and is refused when it may not', () => {
        const shares = { roomRef, deal: 1, pass: null, dealt: [['a'], ['b']], passed: [null, null], pile: ['c'] };
        const proof = { deal: 1, holds: ['a'], lacks: ['b'] };
        const take = { deal: 1, count: 1 };
        const proved = { ...move, proof, take };
        expect(computeRolled({ change: { proof, take }, hidden: { shares } }).outcome).toEqual({ status: 'appended', move: proved });
        expect(decodeRoomMove(proved)).toEqual(proved);
        expect(computeRolled({ change: { proof: { ...proof, holds: ['b'] } }, hidden: { shares } })).toEqual(refused('values-not-held'));
        expect(computeRolled({ change: { take: { ...take, count: 2 } }, hidden: { shares } })).toEqual(refused('pile-empty'));
        expect(computeRolled({ change: { proof } })).toEqual(refused('deal-unavailable'));
    });

    it('is refused where a player’s browser runs the list, because that player could choose the values', () => {
        expect(computeRolled({ hidden: null })).toEqual(refused('server-only'));
    });

    it('is refused with a stale number, whatever was drawn', () => {
        expect(computeRolled({ change: { expectedNumber: 2 } })).toEqual(refused('number-conflict'));
    });

    it.each([1, 100])('counts toward the limits with its longest values, also when every die shows %i', (face) => {
        const roll = { dice: 20, sides: 100 };
        const fill = (length: number, listBytes = 0) =>
            computeRolled({
                change: { value: 'x'.repeat(length), roll },
                hidden: { rolled: Array<number>(roll.dice).fill(face) },
                record: { ...list, listBytes }
            });
        // A quoted text of 3,980 characters is 3,982 bytes, and the roll with twenty times 100 is 114: together 4,096.
        expect(fill(3_980).outcome.status).toBe('appended');
        expect(fill(3_981)).toEqual(refused('move-too-large'));
        // A text of one character makes the same move 117 bytes, and the list holds 1,048,576.
        expect(fill(1, 1_048_459).outcome.status).toBe('appended');
        expect(fill(1, 1_048_460)).toEqual(refused('list-too-large'));
    });
});

describe('what a player asks for', () => {
    const { rollDice, rollSides } = ROOM_MOVE_LIST_LIMITS;

    it.each([{ dice: 1, sides: 2 }, { dice: rollDice, sides: rollSides }])('may be %j', (roll) => {
        const change = { ...append, roll };
        expect(decodeRoomMoveListChange(change)).toStrictEqual(change);
    });

    it.each([
        { dice: 0, sides: 6 },
        { dice: 1, sides: 1 },
        { dice: rollDice + 1, sides: 6 },
        { dice: 1, sides: rollSides + 1 },
        { dice: 1.5, sides: 6 },
        { dice: 1 },
        { ...TWO_DICE, rolled: [6, 6] },
        [2, 6]
    ])('may not be %j', (roll) => {
        expect(() => decodeRoomMoveListChange({ ...append, roll })).toThrow(/roll/i);
    });

    it.each([
        { action: 'deal', listId: 'list-1', expectedNumber: 1, values: ['a', 'b'], handSize: 1, pass: null },
        { action: 'pass', listId: 'list-1', deal: 1, values: ['a'] }
    ])('is not part of a $action', (change) => {
        expect(decodeRoomMoveListChange(change)).toStrictEqual(change);
        expect(() => decodeRoomMoveListChange({ ...change, roll: TWO_DICE })).toThrow();
    });

    it('never includes the values', () => {
        expect(() => decodeRoomMoveListChange({ ...append, roll: TWO_DICE, rolled: [6, 6] })).toThrow();
    });
});

describe('an entry with a roll', () => {
    const entry = { number: 1, seat: 1, acceptedAtEpochMs: 7, value: null };

    it.each(
        [
            ['values without what was asked', { rolled: [1, 2] }],
            ['what was asked without values', { roll: TWO_DICE }],
            ['too few values', { roll: TWO_DICE, rolled: [1] }],
            ['a value above the sides', { roll: TWO_DICE, rolled: [1, 7] }],
            ['a value below one', { roll: TWO_DICE, rolled: [0, 1] }],
            ['a deal', { roll: TWO_DICE, rolled: [1, 2], dealt: { values: ['a'], handSize: 1, pass: null } }],
            ['a pass', { roll: TWO_DICE, rolled: [1, 2], passed: { deal: 1 } }]
        ] as const
    )('is invalid with %s', (_name, facts) => {
        expect(() => decodeRoomMove({ ...entry, ...facts })).toThrow(/room move|roll/i);
    });
});

describe('the drawn values', () => {
    it('are one from one to the number of sides for each of the dice', () => {
        const draws = [0, 5, 9].map((drawn) => drawn / 2 ** 32);
        expect(computeRolledValues({ dice: 3, sides: 6 }, () => draws.shift()!)).toEqual([1, 6, 4]);
    });
});
