import { describe, expect, it } from 'vitest';

import { AL_CHANNEL_SEND_DEFAULTS } from '@shared/al-contracts/resolve-al-channel-send-defaults.ts';

import {
    computeRoomSendSchedule,
    type RoomSendScheduledSend
} from '../../../../../apps/api-v1/scripts/perf/alm-room-send/compute-room-send-schedule.ts';
import {
    ROOM_SEND_CELL_CONSTANTS,
    ROOM_SEND_REFERENCE_OBSERVATION_TAIL_MS
} from '../../../../../apps/api-v1/scripts/perf/alm-room-send/room-send-cell-constants.ts';

const ROOM_PEER_IDS = [
    'session-01-a',
    'session-02-b',
    'session-03-c',
    'session-04-a',
    'session-05-b',
    'session-06-c',
    'session-07-a',
    'session-08-b',
    'session-09-c',
    'session-10-a',
    'session-11-b',
    'session-12-c',
    'session-13-a',
    'session-14-b',
    'session-15-c'
];

function toSendsOf(sends: readonly RoomSendScheduledSend[], publisherPeerId: string): RoomSendScheduledSend[] {
    return sends.filter((send) => send.publisherPeerId === publisherPeerId);
}

function toRoomWithout(peerId: string): string[] {
    return ROOM_PEER_IDS.filter((roomPeerId) => roomPeerId !== peerId);
}

describe('computeRoomSendSchedule', () => {
    it('places five publishers on instances a, b, c, a, b and offers 200 sends in 20 s', () => {
        const schedule = computeRoomSendSchedule({
            ordering: 'ordering-key',
            purpose: 'notification',
            sessions: 15,
            publishers: 5,
            sendsPerSecond: 2,
            durationS: 20,
            delayMs: 0,
            senderRecovery: 'none',
            silentRecipients: 0,
            applicationPoolMaxConnections: 5
        });

        expect(schedule.sessions.map(({ peerId }) => peerId)).toEqual(ROOM_PEER_IDS);
        expect(schedule.sessions.map(({ instanceIndex }) => instanceIndex)).toEqual(
            [0, 1, 2, 0, 1, 2, 0, 1, 2, 0, 1, 2, 0, 1, 2]
        );
        expect(schedule.sessions.map(({ role }) => role)).toEqual([
            'publisher',
            'publisher',
            'publisher',
            'publisher',
            'publisher',
            'recipient',
            'recipient',
            'recipient',
            'recipient',
            'recipient',
            'recipient',
            'recipient',
            'recipient',
            'recipient',
            'recipient'
        ]);

        expect(schedule.sends).toHaveLength(200);
        expect(new Set(schedule.sends.map(({ msgId }) => msgId)).size).toBe(200);
        const publishers = [
            ['session-01-a', 0, 0, 19_500],
            ['session-02-b', 1, 100, 19_600],
            ['session-03-c', 2, 200, 19_700],
            ['session-04-a', 0, 300, 19_800],
            ['session-05-b', 1, 400, 19_900]
        ] as const;
        for (const [publisherPeerId, instanceIndex, firstDueOffsetMs, lastDueOffsetMs] of publishers) {
            const offers = toSendsOf(schedule.sends, publisherPeerId);
            expect(offers.map(({ seq }) => seq)).toEqual(Array.from({ length: 40 }, (_, index) => index + 1));
            expect(new Set(offers.map(({ publisherInstanceIndex }) => publisherInstanceIndex)))
                .toEqual(new Set([instanceIndex]));
            expect(offers[0].dueOffsetMs).toBe(firstDueOffsetMs);
            expect(offers[39].dueOffsetMs).toBe(lastDueOffsetMs);
            expect(offers.map(({ expectedRecipientPeerIds }) => expectedRecipientPeerIds)).toEqual(
                Array.from({ length: 40 }, () => toRoomWithout(publisherPeerId))
            );
        }
    });

    it('lists the sends in the order they fall due and names each after its publisher and its number among that publisher\'s offers', () => {
        const schedule = computeRoomSendSchedule({
            ordering: 'ordering-key',
            purpose: 'notification',
            sessions: 15,
            publishers: 5,
            sendsPerSecond: 2,
            durationS: 20,
            delayMs: 0,
            senderRecovery: 'none',
            silentRecipients: 0,
            applicationPoolMaxConnections: 5
        });

        expect(schedule.sends.slice(0, 6).map(({ msgId, dueOffsetMs }) => [msgId, dueOffsetMs])).toEqual([
            ['session-01-a-send-1', 0],
            ['session-02-b-send-1', 100],
            ['session-03-c-send-1', 200],
            ['session-04-a-send-1', 300],
            ['session-05-b-send-1', 400],
            ['session-01-a-send-2', 500]
        ]);
        expect(schedule.sends[199]).toEqual({
            msgId: 'session-05-b-send-40',
            publisherPeerId: 'session-05-b',
            publisherInstanceIndex: 1,
            seq: 40,
            dueOffsetMs: 19_900,
            expectedRecipientPeerIds: toRoomWithout('session-05-b')
        });
    });

    it('gives one publisher sends of its own that the fourteen other sessions read', () => {
        const schedule = computeRoomSendSchedule({
            ordering: 'ordering-key',
            purpose: 'notification',
            sessions: 15,
            publishers: 1,
            sendsPerSecond: 5,
            durationS: 2,
            delayMs: 5,
            senderRecovery: 'none',
            silentRecipients: 0,
            applicationPoolMaxConnections: 5
        });

        expect(schedule.sessions.filter(({ role }) => role === 'publisher').map(({ peerId }) => peerId)).toEqual([
            'session-01-a'
        ]);
        expect(schedule.sends.map(({ publisherPeerId, seq, dueOffsetMs }) => [publisherPeerId, seq, dueOffsetMs]))
            .toEqual([
                ['session-01-a', 1, 0],
                ['session-01-a', 2, 200],
                ['session-01-a', 3, 400],
                ['session-01-a', 4, 600],
                ['session-01-a', 5, 800],
                ['session-01-a', 6, 1_000],
                ['session-01-a', 7, 1_200],
                ['session-01-a', 8, 1_400],
                ['session-01-a', 9, 1_600],
                ['session-01-a', 10, 1_800]
            ]);
        expect(schedule.sends[0].expectedRecipientPeerIds).toEqual(toRoomWithout('session-01-a'));
    });

    it('makes the last sessions of the room its silent recipients, never a publisher, and keeps each in every audience', () => {
        const schedule = computeRoomSendSchedule({
            ordering: 'unordered',
            purpose: 'notification',
            sessions: 15,
            publishers: 5,
            sendsPerSecond: 2,
            durationS: 20,
            delayMs: 0,
            senderRecovery: 'none',
            silentRecipients: 2,
            applicationPoolMaxConnections: 5
        });

        expect(schedule.sessions.map(({ role }) => role)).toEqual([
            ...Array.from({ length: 5 }, () => 'publisher'),
            ...Array.from({ length: 8 }, () => 'recipient'),
            'silent-recipient',
            'silent-recipient'
        ]);
        expect(schedule.sessions.slice(13).map(({ peerId }) => peerId)).toEqual(['session-14-b', 'session-15-c']);
        expect(schedule.silentRecipientPeerIds).toEqual(['session-14-b', 'session-15-c']);
        expect(
            schedule.sends.every(({ expectedRecipientPeerIds }) =>
                expectedRecipientPeerIds.includes('session-14-b') && expectedRecipientPeerIds.includes('session-15-c')
            )
        ).toBe(true);
        expect(schedule.sends.map(({ msgId, dueOffsetMs }) => [msgId, dueOffsetMs])).toEqual(
            computeRoomSendSchedule({
                ordering: 'unordered',
                purpose: 'notification',
                sessions: 15,
                publishers: 5,
                sendsPerSecond: 2,
                durationS: 20,
                delayMs: 0,
                senderRecovery: 'none',
                silentRecipients: 0,
                applicationPoolMaxConnections: 5
            }).sends.map(({ msgId, dueOffsetMs }) => [msgId, dueOffsetMs])
        );
    });

    it('lets all fifteen sessions publish: each send still goes to the fourteen others, never to its publisher', () => {
        const schedule = computeRoomSendSchedule({
            ordering: 'ordering-key',
            purpose: 'notification',
            sessions: 15,
            publishers: 15,
            sendsPerSecond: 1,
            durationS: 2,
            delayMs: 0,
            senderRecovery: 'none',
            silentRecipients: 0,
            applicationPoolMaxConnections: 5
        });

        expect(schedule.sessions.map(({ role }) => role)).toEqual(Array.from({ length: 15 }, () => 'publisher'));
        expect(schedule.silentRecipientPeerIds).toEqual([]);
        expect(schedule.sends).toHaveLength(30);
        for (const send of schedule.sends) {
            expect(send.expectedRecipientPeerIds).toEqual(toRoomWithout(send.publisherPeerId));
        }
        const dueOffsetsMs = schedule.sends.map(({ dueOffsetMs }) => dueOffsetMs);
        expect(dueOffsetsMs).toEqual(dueOffsetsMs.toSorted((left, right) => left - right));
        expect(new Set(dueOffsetsMs).size).toBe(30);
        expect(dueOffsetsMs[29]).toBeLessThan(2_000);
    });

    it('places a send at its own multiple of the period, so a period that is no whole millisecond never drifts', () => {
        const schedule = computeRoomSendSchedule({
            ordering: 'ordering-key',
            purpose: 'notification',
            sessions: 15,
            publishers: 1,
            sendsPerSecond: 3,
            durationS: 3,
            delayMs: 0,
            senderRecovery: 'none',
            silentRecipients: 0,
            applicationPoolMaxConnections: 5
        });

        expect(schedule.sends.filter(({ seq }) => [1, 4, 7].includes(seq)).map(({ dueOffsetMs }) => dueOffsetMs))
            .toEqual([0, 1_000, 2_000]);
    });

    it('gives each session one ACK offset inside the spread, the same on every call and under every shape', () => {
        const reference = computeRoomSendSchedule({
            ordering: 'ordering-key',
            purpose: 'notification',
            sessions: 15,
            publishers: 5,
            sendsPerSecond: 2,
            durationS: 20,
            delayMs: 0,
            senderRecovery: 'none',
            silentRecipients: 0,
            applicationPoolMaxConnections: 5
        });
        const onePublisher = computeRoomSendSchedule({
            ordering: 'ordering-key',
            purpose: 'notification',
            sessions: 15,
            publishers: 1,
            sendsPerSecond: 5,
            durationS: 2,
            delayMs: 5,
            senderRecovery: 'none',
            silentRecipients: 0,
            applicationPoolMaxConnections: 5
        });

        expect(reference.sessions.map(({ ackOffsetMs }) => ackOffsetMs)).toEqual(
            [0, 6, 13, 20, 26, 33, 40, 46, 53, 60, 66, 73, 80, 86, 93]
        );
        expect(onePublisher.sessions.map(({ peerId, ackOffsetMs }) => [peerId, ackOffsetMs])).toEqual(
            reference.sessions.map(({ peerId, ackOffsetMs }) => [peerId, ackOffsetMs])
        );
        expect(
            computeRoomSendSchedule({
                ordering: 'ordering-key',
                purpose: 'notification',
                sessions: 15,
                publishers: 5,
                sendsPerSecond: 2,
                durationS: 20,
                delayMs: 0,
                senderRecovery: 'none',
                silentRecipients: 0,
                applicationPoolMaxConnections: 5
            })
        )
            .toEqual(reference);
    });

    it('holds a room of two sessions: one publisher on instance a whose sends the session on instance b reads', () => {
        const schedule = computeRoomSendSchedule({
            ordering: 'unordered',
            purpose: 'notification',
            sessions: 2,
            publishers: 1,
            sendsPerSecond: 2,
            durationS: 2,
            delayMs: 0,
            senderRecovery: 'none',
            silentRecipients: 0,
            applicationPoolMaxConnections: 5
        });

        expect(schedule.sessions).toEqual([
            { peerId: 'session-01-a', instanceIndex: 0, role: 'publisher', ackOffsetMs: 0 },
            { peerId: 'session-02-b', instanceIndex: 1, role: 'recipient', ackOffsetMs: 6 }
        ]);
        expect(schedule.sends.map(({ msgId, expectedRecipientPeerIds }) => [msgId, expectedRecipientPeerIds])).toEqual([
            ['session-01-a-send-1', ['session-02-b']],
            ['session-01-a-send-2', ['session-02-b']],
            ['session-01-a-send-3', ['session-02-b']],
            ['session-01-a-send-4', ['session-02-b']]
        ]);
    });

    it('makes the last session of a smaller room its silent recipient', () => {
        const schedule = computeRoomSendSchedule({
            ordering: 'unordered',
            purpose: 'notification',
            sessions: 3,
            publishers: 1,
            sendsPerSecond: 1,
            durationS: 1,
            delayMs: 0,
            senderRecovery: 'none',
            silentRecipients: 1,
            applicationPoolMaxConnections: 5
        });

        expect(schedule.sessions.map(({ role }) => role)).toEqual(['publisher', 'recipient', 'silent-recipient']);
        expect(schedule.silentRecipientPeerIds).toEqual(['session-03-c']);
    });

    it('offers unordered sends on the schedule of the same shape on the ordering key', () => {
        const load = {
            purpose: 'notification',
            sessions: 15,
            publishers: 5,
            sendsPerSecond: 2,
            durationS: 20,
            delayMs: 0,
            senderRecovery: 'client-stand-in',
            silentRecipients: 0,
            applicationPoolMaxConnections: 5
        } as const;

        expect(computeRoomSendSchedule({ ordering: 'unordered', ...load }))
            .toEqual(computeRoomSendSchedule({ ordering: 'ordering-key', ...load }));
    });
});

describe('ROOM_SEND_CELL_CONSTANTS', () => {
    it('fixes fifteen sessions on three instances, a 30 s lifetime, a 45 s grace and a 100 ms ACK spread', () => {
        expect(ROOM_SEND_CELL_CONSTANTS).toEqual({
            maxSessionCount: 15,
            instanceCount: 3,
            listenerPoolMaxConnections: 1,
            poolIdleTimeoutSeconds: 0,
            sendLifetimeMs: 30_000,
            receiptGraceMs: 45_000,
            ackSpreadMs: 100
        });
    });

    it('gives the sends of both receipted purposes the lifetime the tail is cut to', () => {
        expect(AL_CHANNEL_SEND_DEFAULTS.command.ttlMs).toBe(ROOM_SEND_CELL_CONSTANTS.sendLifetimeMs);
        expect(AL_CHANNEL_SEND_DEFAULTS.notification.ttlMs).toBe(ROOM_SEND_CELL_CONSTANTS.sendLifetimeMs);
    });

    it('observes a reference run for 75 s after its last offer: a send\'s lifetime and a receipt\'s grace', () => {
        expect(ROOM_SEND_REFERENCE_OBSERVATION_TAIL_MS).toBe(75_000);
    });
});
