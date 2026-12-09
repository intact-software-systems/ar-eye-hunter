import { describe, expect, it } from 'vitest';

import {
    validateRoomSendShape,
    type RoomSendShape
} from '../../../../../apps/api-v1/scripts/perf/alm-room-send/validate-room-send-shape.ts';

const REFERENCE_SHAPE: RoomSendShape = {
    ordering: 'ordering-key',
    purpose: 'notification',
    sessions: 15,
    publishers: 5,
    sendsPerSecond: 2,
    durationS: 20,
    delayMs: 0,
    senderRecovery: 'client-stand-in',
    silentRecipients: 0,
    applicationPoolMaxConnections: 5
};

/** A shape as decoded JSON hands it over, wrong in each field; the validator never repeats a text it was given. */
const SHAPE_WRONG_IN_EACH_FIELD: RoomSendShape = JSON.parse(
    '{"ordering":"postgres://app:s3cret-pw@db","purpose":"postgres://app:s3cret-pw@db","sessions":1,"publishers":16,"sendsPerSecond":0,"durationS":2.5,"delayMs":-1,' +
        '"senderRecovery":"postgres://app:s3cret-pw@db","silentRecipients":-1,"applicationPoolMaxConnections":0}'
);

describe('validateRoomSendShape', () => {
    it('finds no issue in the reference shape, in one publisher, or in all fifteen sessions publishing', () => {
        expect(validateRoomSendShape(REFERENCE_SHAPE)).toEqual([]);
        expect(validateRoomSendShape({ ...REFERENCE_SHAPE, ordering: 'unordered' })).toEqual([]);
        expect(validateRoomSendShape({ ...REFERENCE_SHAPE, publishers: 1, delayMs: 5 })).toEqual([]);
        expect(validateRoomSendShape({ ...REFERENCE_SHAPE, publishers: 15, sendsPerSecond: 1, durationS: 1 }))
            .toEqual([]);
        expect(validateRoomSendShape({ ...REFERENCE_SHAPE, senderRecovery: 'none' })).toEqual([]);
        expect(validateRoomSendShape({ ...REFERENCE_SHAPE, applicationPoolMaxConnections: 1 })).toEqual([]);
    });

    it('returns every issue of a shape that is wrong in each field', () => {
        expect(validateRoomSendShape(SHAPE_WRONG_IN_EACH_FIELD)).toEqual([
            { code: 'invalid-ordering', message: 'ordering must be ordering-key or unordered' },
            { code: 'invalid-purpose', message: 'purpose must be notification or command' },
            { code: 'invalid-sessions', message: 'sessions must be a whole number from 2 to 15; received 1' },
            {
                code: 'invalid-publishers',
                message: 'publishers must be a whole number from 1 to 15, the sessions of the room; received 16'
            },
            {
                code: 'invalid-sends-per-second',
                message: 'sendsPerSecond must be a whole number of at least 1; received 0'
            },
            { code: 'invalid-duration-s', message: 'durationS must be a whole number of at least 1; received 2.5' },
            { code: 'invalid-delay-ms', message: 'delayMs must be a whole number of at least 0; received -1' },
            { code: 'invalid-sender-recovery', message: 'senderRecovery must be none or client-stand-in' },
            {
                code: 'invalid-silent-recipients',
                message: 'silentRecipients must be a whole number from 0 to 14, the sessions that do not publish; ' +
                    'received -1'
            },
            {
                code: 'invalid-application-pool',
                message: 'applicationPoolMaxConnections must be a whole number of at least 1; received 0'
            }
        ]);
    });

    it('takes as many silent recipients as the sessions that do not publish, and refuses one more', () => {
        expect(validateRoomSendShape({ ...REFERENCE_SHAPE, silentRecipients: 1 })).toEqual([]);
        expect(validateRoomSendShape({ ...REFERENCE_SHAPE, silentRecipients: 10 })).toEqual([]);
        expect(validateRoomSendShape({ ...REFERENCE_SHAPE, publishers: 15, silentRecipients: 0 })).toEqual([]);
        expect(validateRoomSendShape({ ...REFERENCE_SHAPE, silentRecipients: 11 })).toEqual([{
            code: 'invalid-silent-recipients',
            message: 'silentRecipients must be a whole number from 0 to 10, the sessions that do not publish; ' +
                'received 11'
        }]);
        expect(validateRoomSendShape({ ...REFERENCE_SHAPE, publishers: 15, silentRecipients: 1 })).toEqual([{
            code: 'invalid-silent-recipients',
            message: 'silentRecipients must be a whole number from 0 to 0, the sessions that do not publish; ' +
                'received 1'
        }]);
    });

    it('takes a room of two to fifteen sessions, and bounds the publishers and the silent recipients by it', () => {
        expect(validateRoomSendShape({ ...REFERENCE_SHAPE, sessions: 2, publishers: 1 })).toEqual([]);
        expect(validateRoomSendShape({ ...REFERENCE_SHAPE, sessions: 2, publishers: 2 })).toEqual([]);
        expect(validateRoomSendShape({ ...REFERENCE_SHAPE, sessions: 2, publishers: 1, silentRecipients: 1 }))
            .toEqual([]);
        expect(validateRoomSendShape({ ...REFERENCE_SHAPE, sessions: 16 })).toEqual([
            { code: 'invalid-sessions', message: 'sessions must be a whole number from 2 to 15; received 16' }
        ]);
        expect(validateRoomSendShape({ ...REFERENCE_SHAPE, sessions: 2, publishers: 3 })).toEqual([{
            code: 'invalid-publishers',
            message: 'publishers must be a whole number from 1 to 2, the sessions of the room; received 3'
        }]);
        expect(validateRoomSendShape({ ...REFERENCE_SHAPE, sessions: 2, publishers: 1, silentRecipients: 2 }))
            .toEqual([{
                code: 'invalid-silent-recipients',
                message: 'silentRecipients must be a whole number from 0 to 1, the sessions that do not publish; ' +
                    'received 2'
            }]);
    });

    it('takes either purpose of a receipted channel', () => {
        expect(validateRoomSendShape({ ...REFERENCE_SHAPE, purpose: 'command' })).toEqual([]);
    });

    it('refuses an ordering it does not know, and repeats nothing of it', () => {
        const shape: RoomSendShape = JSON.parse(JSON.stringify({ ...REFERENCE_SHAPE, ordering: 'ordered' }));

        expect(validateRoomSendShape(shape)).toEqual([
            { code: 'invalid-ordering', message: 'ordering must be ordering-key or unordered' }
        ]);
    });

    it.each([
        ['a fraction of a session', { ...REFERENCE_SHAPE, sessions: 2.5 }, 'invalid-sessions'],
        ['no publisher', { ...REFERENCE_SHAPE, publishers: 0 }, 'invalid-publishers'],
        ['a fraction of a publisher', { ...REFERENCE_SHAPE, publishers: 1.5 }, 'invalid-publishers'],
        ['a rate that is not a number', { ...REFERENCE_SHAPE, sendsPerSecond: Number.NaN }, 'invalid-sends-per-second'],
        ['a rate that gives a fraction of a send', { ...REFERENCE_SHAPE, sendsPerSecond: 0.5 }, 'invalid-sends-per-second'],
        ['an endless window', { ...REFERENCE_SHAPE, durationS: Number.POSITIVE_INFINITY }, 'invalid-duration-s'],
        ['no window', { ...REFERENCE_SHAPE, durationS: 0 }, 'invalid-duration-s'],
        ['a fraction of a millisecond of delay', { ...REFERENCE_SHAPE, delayMs: 0.5 }, 'invalid-delay-ms'],
        ['a fraction of a silent recipient', { ...REFERENCE_SHAPE, silentRecipients: 0.5 }, 'invalid-silent-recipients'],
        [
            'a fraction of a connection',
            { ...REFERENCE_SHAPE, applicationPoolMaxConnections: 2.5 },
            'invalid-application-pool'
        ]
    ])('refuses %s', (_name, shape, code) => {
        expect(validateRoomSendShape(shape).map((issue) => issue.code)).toEqual([code]);
    });
});
