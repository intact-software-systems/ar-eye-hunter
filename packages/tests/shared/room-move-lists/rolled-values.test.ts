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

    it('may also prove something about its seat’s share, and is refused when that is false', () => {
        const shares = { roomRef, deal: 1, pass: null, dealt: [['a'], ['b']], passed: [null, null] };
        const proof = { deal: 1, holds: ['a'], lacks: ['b'] };
        const proved = { ...move, proof };
        expect(computeRolled({ change: { proof }, hidden: { shares } }).outcome).toEqual({ status: 'appended', move: proved });
        expect(decodeRoomMove(proved)).toEqual(proved);
        expect(computeRolled({ change: { proof: { ...proof, holds: ['b'] } }, hidden: { shares } })).toEqual(refused('values-not-held'));
        expect(computeRolled({ change: { proof } })).toEqual(refused('deal-unavailable'));
    });

    it('is refused where a player’s browser runs the list, because that player could choose the values', () => {
        expect(computeRolled({ hidden: null })).toEqual(refused('server-only'));
    });

    it('is refused with a stale number, whatever was drawn', () => {
        expect(computeRolled({ change: { expectedNumber: 2 } })).toEqual(refused('number-conflict'));
    });

    it('fits its limits or not whatever was drawn, so a refusal never tells a low roll from a high one', () => {
        const roll = { dice: ROOM_MOVE_LIST_LIMITS.rollDice, sides: ROOM_MOVE_LIST_LIMITS.rollSides };
        const [low, high] = [1, roll.sides].map((face) => Array<number>(roll.dice).fill(face));
        const statuses = (length: number, listBytes = 0) =>
            [low, high].map((rolled) =>
                computeRolled({
                    change: { value: 'x'.repeat(length), roll },
                    hidden: { rolled },
                    record: { ...list, listBytes }
                }).outcome.status
            );
        const { moveBytes, listBytes } = ROOM_MOVE_LIST_LIMITS;
        const lengths = Array.from({ length: 200 }, (_, index) => moveBytes - index);
        const byLength = lengths.map((length) => statuses(length));
        const byListSize = lengths.map((_, index) => statuses(1, listBytes - index));
        for (const answers of [byLength, byListSize]) {
            expect(answers.every(([lowAnswer, highAnswer]) => lowAnswer === highAnswer)).toBe(true);
            expect(new Set(answers.flat())).toEqual(new Set(['refused', 'appended']));
        }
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
            ['a deal', { roll: TWO_DICE, rolled: [1, 2], dealt: { values: ['a'], pass: null } }],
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
