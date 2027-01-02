import { computeRoomMoveListChange } from '@shared/api/room-move-lists/compute-room-move-list-change.ts';
import { decodeRoomMoveListChange, type RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveListRecord } from '@shared/api/room-move-lists/room-move-list-record.ts';
import { ROOM_MOVE_LIST_LIMITS } from '@shared/api/room-move-lists/room-move-list.ts';
import {
    decodeRoomTurnAlertChange,
    decodeRoomTurnAlertOutcome
} from '@shared/api/room-move-lists/turn-alerts/room-turn-alert-change.ts';
import { decodeRoomTurnAlertMessage } from '@shared/api/room-move-lists/turn-alerts/room-turn-alert-message.ts';
import { describe, expect, it } from 'vitest';

import { createGroupSnapshotFixture } from '../../shared-web/authoritative-group-fixtures.ts';

const room = { applicationId: 'app', workspaceId: 'default', groupId: 'room' };
const append = { action: 'append', listId: 'list-1', expectedNumber: 1, value: 'e4' } as const;
const list: RoomMoveListRecord = {
    roomRef: room,
    listId: 'list-1',
    rulesId: 'rules@1',
    seats: [{ seat: 1, principalId: 'ada' }, { seat: 2, principalId: 'ben' }],
    openedAtEpochMs: 1,
    lastNumber: 0,
    listBytes: 0,
    reports: []
};

describe('the seats a move alerts', () => {
    it.each(
        [
            ['no list of seats', 2],
            ['an empty list', []],
            ['the same seat twice', [2, 2]],
            ['seat zero', [0]],
            ['a seat no list has', [ROOM_MOVE_LIST_LIMITS.seats + 1]],
            ['more seats than a list has', Array.from({ length: ROOM_MOVE_LIST_LIMITS.seats + 1 }, (_seat, index) => index + 1)],
            ['a seat that is no number', ['2']]
        ] as const
    )('are refused as malformed: %s', (_name, alertSeats) => {
        expect(() => decodeRoomMoveListChange({ ...append, alertSeats })).toThrow(/alert/i);
    });

    it('are kept in the change, and a move without them stays the exact old change', () => {
        expect(decodeRoomMoveListChange({ ...append, alertSeats: [2] })).toEqual({ ...append, alertSeats: [2] });
        expect(decodeRoomMoveListChange(append)).toStrictEqual(append);
    });

    it('are kept beside a proof', () => {
        const change = { ...append, proof: { deal: 1, holds: ['a'], lacks: [] }, alertSeats: [2] };
        expect(decodeRoomMoveListChange(change)).toStrictEqual(change);
    });

    function computeAppend(alertSeats: readonly number[]) {
        const snapshot = createGroupSnapshotFixture({ ...room, sessionIds: ['ada', 'ben'] });
        const change: RoomMoveListChange.Append = { ...append, alertSeats };
        return computeRoomMoveListChange(
            { snapshot, nowEpochMs: 2, list, hidden: null },
            { roomRef: room, principalId: 'ada', sessionId: 'ada' },
            change
        );
    }

    it('never become part of the stored move', () => {
        const move = { number: 1, seat: 1, acceptedAtEpochMs: 2, value: 'e4' };
        expect(computeAppend([2])).toMatchObject({ outcome: { status: 'appended' }, write: { list: { lastNumber: 1 } } });
        expect(computeAppend([2]).write?.move).toStrictEqual(move);
        expect(computeAppend([2]).outcome).toStrictEqual({ status: 'appended', move });
    });

    it.each([['the list does not have', [2, 3]], ['the mover has itself', [1]]])(
        'refuse the whole move when one of them is a seat %s',
        (_name, alertSeats) => {
            expect(computeAppend(alertSeats)).toEqual({
                outcome: { status: 'refused', code: 'alert-seat-invalid' },
                write: null
            });
        }
    );
});

describe('the consent of one device', () => {
    const subscription = {
        endpoint: 'https://push.example.com/ada',
        p256dh: 'B' + 'A'.repeat(86),
        auth: 'A'.repeat(22)
    };

    it('is turned on with its subscription and off with its endpoint', () => {
        for (const change of [{ action: 'enable', subscription }, { action: 'disable', endpoint: subscription.endpoint }]) {
            expect(decodeRoomTurnAlertChange(change)).toEqual(change);
        }
    });

    it.each(
        [
            ['an unknown action', { action: 'toggle', subscription }],
            ['a caller that names the player', { action: 'enable', subscription, principalId: 'ben' }],
            ['an endpoint that is not HTTPS', { action: 'disable', endpoint: 'http://push.example.com/ada' }],
            ['an enabling without keys', { action: 'enable', subscription: { endpoint: subscription.endpoint } }]
        ] as const
    )('refuses %s', (_name, change) => {
        expect(() => decodeRoomTurnAlertChange(change)).toThrow();
    });

    it('has an answer that cannot carry an endpoint', () => {
        for (const outcome of [{ status: 'enabled' }, { status: 'disabled' }, { status: 'refused', code: 'too-many-devices' }]) {
            expect(decodeRoomTurnAlertOutcome(outcome)).toEqual(outcome);
        }
        expect(() => decodeRoomTurnAlertOutcome({ status: 'enabled', endpoint: subscription.endpoint })).toThrow();
    });
});

describe('the notification', () => {
    const message = { type: 'rallar-your-turn', room, listId: 'list-1', moveNumber: 7, tag: 'a'.repeat(32) };

    it('names the room, the list and the move, and nothing else', () => {
        expect(decodeRoomTurnAlertMessage(message)).toEqual(message);
        for (const more of [{ value: 'e4' }, { player: 'ada' }, { url: 'https://example.com' }]) {
            expect(() => decodeRoomTurnAlertMessage({ ...message, ...more })).toThrow();
        }
    });

    it.each([['another type', { type: 'rallar-seat-ready' }], ['a long tag', { tag: 'a'.repeat(33) }], ['move zero', { moveNumber: 0 }]])(
        'is refused with %s',
        (_name, change) => {
            expect(() => decodeRoomTurnAlertMessage({ ...message, ...change })).toThrow();
        }
    );
});
