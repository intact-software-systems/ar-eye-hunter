import { describe, expect, it } from 'vitest';

import { computeAlmSevereRunDeliveries } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/measures/compute-alm-severe-deliveries.ts';
import { computeAlmSeverePlayerSlots } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/measures/compute-alm-severe-online-slots.ts';
import { computeAlmSevereRunMeasures } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/measures/compute-alm-severe-run-measures.ts';

import { at, toAlmSevereRunRecord, toReading, toSpan, type TestRun, type TestSend } from './alm-severe-run-record-fixture.ts';

/** The verdict of each slot of the span, by the slot's start. */
function readVerdicts(run: TestRun, playerId: string, startsAt: number, endsAt: number): Readonly<Record<number, string>> {
    const deliveries = computeAlmSevereRunDeliveries(toAlmSevereRunRecord(run));
    return Object.fromEntries(
        computeAlmSeverePlayerSlots(deliveries, playerId, toSpan(startsAt, endsAt))
            .map((slot) => [slot.startsAtEpochMs - at(0), slot.verdict])
    );
}

/** Sent when due, with a lifetime of 5 s. */
function toSend(sentAt: number, arrivals: Readonly<Record<string, number>>): TestSend {
    return { at: sentAt, deadline: sentAt + 5000, arrivals };
}

/** One command a second from a to c. The bad phase holds ten whole slots, 2,000 to 11,000, and half of an eleventh. */
const RUN: TestRun = {
    phaseEnds: [2000, 12_500, 14_500, 19_500],
    networkReturned: 12_500,
    streams: [{
        sender: 'a',
        kind: 'command',
        firstDue: 100,
        intervalMs: 1000,
        ends: 14_500,
        sends: [
            toSend(100, { c: 200 }),
            toSend(1100, { c: 1200 }),
            toSend(2100, { c: 2200 }),
            toSend(3100, { c: 3200 }),
            toSend(4100, { c: 4200 }),
            // Exactly at the deadline.
            toSend(5100, { c: 10_100 }),
            // 1 ms before it.
            toSend(6100, { c: 11_099 }),
            toSend(7100, { c: 7200 }),
            toSend(8100, { c: 8200 }),
            toSend(9100, { c: 9200 }),
            toSend(10_100, { c: 10_200 }),
            toSend(11_100, { c: 11_200 }),
            // In the slot the end of the phase cuts short.
            toSend(12_100, {}),
            toSend(13_100, { c: 13_200 }),
            { at: 14_100, deadline: 19_501, arrivals: {} }
        ]
    }],
    players: [
        { playerId: 'a' },
        {
            playerId: 'c',
            connected: [[0, 2000], [2000, 4000], [4001, 6000], [6000, 19_500]],
            listed: [
                ...[500, 1500, 2500, 3500, 4500, 5500, 6500].map((ms) => toReading(ms, 'listed')),
                toReading(7500, 'failed'),
                toReading(8500, 'not-listed'),
                // The read due at 9,500 came late, on the first instant of the next slot.
                toReading(10_000, 'listed'),
                ...[11_500, 12_600, 13_600].map((ms) => toReading(ms, 'listed'))
            ]
        }
    ]
};

describe('the online slots', () => {
    it('are online only while connected, listed and delivering', () => {
        expect(readVerdicts(RUN, 'c', 2000, 12_500)).toEqual({
            // Connected from the first instant of the one to the last of the other.
            2000: 'online',
            3000: 'online',
            // Connected 1 ms after the slot began.
            4000: 'offline',
            5000: 'offline',
            6000: 'online',
            // The read failed; the one before it said listed.
            7000: 'online',
            8000: 'offline',
            // No read; the one before it said not listed.
            9000: 'offline',
            10_000: 'online',
            11_000: 'online'
        });
    });

    it('give shares per phase, for a room that is online when every player is', () => {
        const { online, recovery } = computeAlmSevereRunMeasures(toAlmSevereRunRecord(RUN));

        const playerC = [
            { phase: 'settled', online: 2, offline: 0, notJudged: 0, onlineOverJudged: 1 },
            { phase: 'bad', online: 6, offline: 4, notJudged: 0, onlineOverJudged: 0.6 },
            { phase: 'recovery', online: 1, offline: 0, notJudged: 1, onlineOverJudged: 1 }
        ];
        expect(online.room).toEqual(playerC);
        // Nothing is due to a, whose own commands are not held against it.
        expect(online.players).toEqual([
            {
                playerId: 'a',
                phases: [
                    { phase: 'settled', online: 2, offline: 0, notJudged: 0, onlineOverJudged: 1 },
                    { phase: 'bad', online: 10, offline: 0, notJudged: 0, onlineOverJudged: 1 },
                    { phase: 'recovery', online: 2, offline: 0, notJudged: 0, onlineOverJudged: 1 }
                ]
            },
            { playerId: 'c', phases: playerC }
        ]);
        // The last slot is not known, so neither is it that the room stayed.
        expect(recovery.untilOnline).toEqual({ kind: 'not-judged' });
    });

    it('are not judged while a command can still arrive, or without a reading for more than 2 s', () => {
        const run: TestRun = {
            phaseEnds: [1000, 5000, 6000, 7000],
            networkReturned: 5000,
            streams: [{
                sender: 'a',
                kind: 'command',
                firstDue: 4100,
                intervalMs: 1000,
                ends: 5000,
                sends: [{ at: 4100, deadline: 9100, arrivals: { c: 4200 } }]
            }],
            players: ['c', 'd'].map((playerId) => ({
                playerId,
                connected: playerId === 'c' ? [[0, 7000]] : [[0, 4000]],
                listed: [
                    toReading(1000, 'listed'),
                    ...[2500, 3500, 4500, 5100].map((ms) => toReading(ms, 'failed'))
                ]
            }))
        };

        expect(readVerdicts(run, 'c', 1000, 6000)).toEqual({
            1000: 'online',
            2000: 'online',
            // The last reading is exactly 2 s old.
            3000: 'online',
            4000: 'not-judged',
            5000: 'not-judged'
        });
        // Player d lost its connection at 4,000: that settles only the slot whose command is not still under way.
        expect(readVerdicts(run, 'd', 3000, 6000)).toEqual({ 3000: 'online', 4000: 'not-judged', 5000: 'offline' });
        expect(computeAlmSevereRunMeasures(toAlmSevereRunRecord(run)).online.room[2]).toMatchObject({ offline: 1, notJudged: 0 });
    });
});

/**
 * The loop pauses 1,000 ms after each send returned and a send takes 50 ms, so no command leaves in the slots at 2,000
 * and 10,000, and none after 12,080. Between 4,050 and 7,880 the publisher waited for a connection.
 */
const PACED_RUN: TestRun = {
    phaseEnds: [3000, 5000, 13_000, 18_000],
    networkReturned: 5000,
    streams: [{
        sender: 'a',
        kind: 'command',
        firstDue: 900,
        intervalMs: 1000,
        ends: 13_000,
        sends: [900, 1950, 3000, 4050, 7880, 8930, 9980, 11_030, 12_080]
            .map((sentAt) => toSend(sentAt, { c: sentAt + 50 }))
    }],
    players: [{ playerId: 'a' }, { playerId: 'c' }]
};

describe('the time until online', () => {
    it('starts at the first slot from which the room stays, and holds no pause of a healthy loop against it', () => {
        expect(readVerdicts(PACED_RUN, 'c', 0, 13_000)).toEqual({
            0: 'online',
            1000: 'online',
            2000: 'online',
            3000: 'online',
            4000: 'offline',
            5000: 'offline',
            6000: 'online',
            7000: 'online',
            8000: 'online',
            9000: 'online',
            10_000: 'online',
            11_000: 'online',
            12_000: 'online'
        });
        expect(computeAlmSevereRunMeasures(toAlmSevereRunRecord(PACED_RUN)).recovery.untilOnline)
            .toEqual({ kind: 'online', afterMs: 1000 });
    });

    it('is not recovered when the last slot is offline, as it is for a publisher that never sent again', () => {
        const [stream] = PACED_RUN.streams;
        const silenced = { ...PACED_RUN, streams: [{ ...stream, sends: stream.sends.slice(0, 5) }] };

        expect(computeAlmSevereRunMeasures(toAlmSevereRunRecord(silenced)).recovery.untilOnline)
            .toEqual({ kind: 'not-recovered' });
    });

    it('says of a room that never left that it did not, and not 0 ms', () => {
        const stayed = { ...PACED_RUN, phaseEnds: [7000, 9000, 13_000, 18_000], networkReturned: 9000 } as const;

        expect(computeAlmSevereRunMeasures(toAlmSevereRunRecord(stayed)).recovery.untilOnline)
            .toEqual({ kind: 'never-left-online' });
    });

    it('is 0 for a room that left during the bad phase and was back for all of the recovery', () => {
        const back = { ...PACED_RUN, phaseEnds: [3000, 6000, 13_000, 18_000], networkReturned: 6000 } as const;

        expect(computeAlmSevereRunMeasures(toAlmSevereRunRecord(back)).recovery.untilOnline)
            .toEqual({ kind: 'online', afterMs: 0 });
    });
});
