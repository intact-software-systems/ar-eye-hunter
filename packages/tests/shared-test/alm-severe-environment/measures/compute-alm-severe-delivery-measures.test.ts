import { describe, expect, it } from 'vitest';

import { computeAlmSevereAge } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/measures/compute-alm-severe-age.ts';
import { computeAlmSevereRunMeasures } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/measures/compute-alm-severe-run-measures.ts';

import { at, toAlmSevereRunRecord, type TestRun, type TestStream } from './alm-severe-run-record-fixture.ts';

/**
 * Publisher a's commands are due at 100, 1100, ... 8100 and its live messages at 0, 500, ... 8500. Command 3 leaves
 * 1 ms before the network turns bad. Player c gets it exactly at its deadline, and no live message at all.
 */
const RUN: TestRun = {
    phaseEnds: [3000, 6000, 9000, 14_000],
    networkReturned: 6000,
    streams: [
        {
            sender: 'a',
            kind: 'command',
            firstDue: 100,
            intervalMs: 1000,
            ends: 9000,
            sends: [
                { at: 100, deadline: 5100, arrivals: { b: 150, c: 160 } },
                { at: 1100, deadline: 6100, chargedRetries: 1, arrivals: { b: 1180, c: 1200 } },
                { at: 2999, deadline: 7999, arrivals: { b: 3400, c: 7999 } },
                { at: 4500, refused: true },
                { at: 5500, deadline: 10_500, chargedRetries: 2, arrivals: { b: 10_499 } },
                { at: 6100, deadline: undefined, arrivals: { b: 6150 } },
                { at: 8100, deadline: 14_001, arrivals: { b: 8200 } },
                { at: 8900, deadline: 14_000, arrivals: { b: 8950 } }
            ]
        },
        {
            sender: 'a',
            kind: 'live',
            firstDue: 0,
            intervalMs: 500,
            ends: 9000,
            sends: [
                { at: 3000, deadline: 4000, arrivals: { b: 3000 } },
                { at: 3500, deadline: 4500, arrivals: {} }
            ]
        }
    ],
    players: [
        { playerId: 'a' },
        // The refusal of command 2 was logged 10 ms before the arrival of its first copy.
        { playerId: 'b', refused: [['a-command-2', 1170], ['a-command-3', 3500], ['a-command-3', 6500]] },
        { playerId: 'c' }
    ]
};

const NO_AGE = { kind: 'no-samples' };
const NONE = { count: 0, sentDuringStall: 0, sentBeforeAnyStall: 0, longestSinceStallMs: 'nothing-to-count' };

describe('the delivery measures of one run', () => {
    const { deliveries, chargedRetries } = computeAlmSevereRunMeasures(toAlmSevereRunRecord(RUN));

    it('states a row for each phase, stream and other player', () => {
        expect(deliveries.map(({ phase, kind, sender, receiver }) => [phase, kind, sender, receiver].join(' '))).toEqual([
            'settled command a b',
            'settled command a c',
            'settled live a b',
            'settled live a c',
            'bad command a b',
            'bad command a c',
            'bad live a b',
            'bad live a c',
            'recovery command a b',
            'recovery command a c',
            'recovery live a b',
            'recovery live a c'
        ]);
    });

    it('gives a message sent 1 ms before the change to the settled phase, and one at its deadline to the late', () => {
        expect(deliveries[0]).toEqual({
            phase: 'settled',
            kind: 'command',
            sender: 'a',
            receiver: 'b',
            scheduled: 3,
            offered: 3,
            arrived: 3,
            arrivedInTime: 3,
            canStillArrive: 0,
            missing: { count: 0, neverAdmitted: NONE, refused: [], keptBack: NONE, noTrace: NONE },
            arrivedOverOffered: 1,
            inTimeOverOffered: 1,
            inTimeOverScheduled: 1,
            copiesReceivedTwice: 3,
            // 50, 80 and 401 ms.
            ageMs: {
                kind: 'recorded',
                count: 3,
                median: 80,
                p95: { value: 401, tooFewSamples: true },
                max: 401
            }
        });
        expect(deliveries[1]).toMatchObject({
            arrived: 3,
            arrivedInTime: 2,
            canStillArrive: 0,
            arrivedOverOffered: 1,
            inTimeOverOffered: 2 / 3,
            inTimeOverScheduled: 2 / 3,
            copiesReceivedTwice: 0,
            ageMs: { median: 100, max: 5000 }
        });
    });

    it('counts a send that was not admitted as offered, and one never offered as scheduled only', () => {
        expect(deliveries[4]).toMatchObject({
            scheduled: 3,
            offered: 2,
            arrived: 1,
            arrivedInTime: 1,
            canStillArrive: 0,
            inTimeOverOffered: 0.5,
            inTimeOverScheduled: 1 / 3,
            ageMs: { count: 1, median: 4999 }
        });
        expect(deliveries[5]).toMatchObject({ offered: 2, arrived: 0, canStillArrive: 0, ageMs: NO_AGE });
    });

    it('says which missing messages can still arrive: the one without a deadline and the one due after the record', () => {
        expect(deliveries[8]).toMatchObject({ offered: 3, arrivedInTime: 3, ageMs: { median: 50, max: 100 } });
        expect(deliveries[9]).toMatchObject({ scheduled: 3, offered: 3, arrived: 0, canStillArrive: 2 });
    });

    it('states no share of nothing, and an arrival in the millisecond of the send as age 0', () => {
        expect(deliveries[2]).toMatchObject({
            scheduled: 6,
            offered: 0,
            arrivedOverOffered: 'nothing-to-count',
            inTimeOverOffered: 'nothing-to-count',
            inTimeOverScheduled: 0,
            ageMs: NO_AGE
        });
        expect(deliveries[6]).toMatchObject({ offered: 2, arrivedOverOffered: 0.5, ageMs: { count: 1, median: 0, max: 0 } });
        expect(deliveries[7]).toMatchObject({ offered: 2, arrived: 0, arrivedOverOffered: 0, ageMs: NO_AGE });
    });

    it('counts the charged retries of a sender once, whatever the number of receivers', () => {
        expect(chargedRetries).toEqual([
            { phase: 'settled', kind: 'command', sender: 'a', retriesCharged: 1 },
            { phase: 'settled', kind: 'live', sender: 'a', retriesCharged: 0 },
            { phase: 'bad', kind: 'command', sender: 'a', retriesCharged: 2 },
            { phase: 'bad', kind: 'live', sender: 'a', retriesCharged: 0 },
            { phase: 'recovery', kind: 'command', sender: 'a', retriesCharged: 0 },
            { phase: 'recovery', kind: 'live', sender: 'a', retriesCharged: 0 }
        ]);
    });
});

/**
 * One live message every 200 ms from 200 on, each with a lifetime of 1,000 ms, and two stalls: 1,000 to 1,500 and 2,000
 * to 3,000. Of the fifteen, b gets the 2nd, 3rd and 12th.
 */
const MISSING_RUN: TestRun = {
    phaseEnds: [100, 4000, 5000, 10_000],
    networkReturned: 4000,
    stalls: [[1000, 1500], [2000, 3000]],
    streams: [{
        sender: 'a',
        kind: 'live',
        firstDue: 200,
        intervalMs: 200,
        ends: 5000,
        sends: Array.from({ length: 15 }, (_, index): TestStream['sends'][number] => {
            const sentAt = 200 + index * 200;
            return index === 7
                ? { at: sentAt, refused: true }
                : { at: sentAt, deadline: sentAt + 1000, arrivals: [1, 2, 11].includes(index) ? { b: sentAt + 50 } : {} };
        })
    }],
    players: [{ playerId: 'a' }, {
        playerId: 'b',
        refused: [['a-live-2', 460], ['a-live-6', 2500]],
        refusals: [
            // Sent at 1,000 with the first stall, due by 2,000: 100 ms before that, and a second copy after it.
            ['a-live-5', 1900, 'expired'],
            ['a-live-5', 2600, 'expired'],
            // Sent at 1,400 in the first stall, due by 2,400.
            ['a-live-7', 2400, 'expired'],
            // Sent at 1,800, 300 ms after the first stall ended, due by 2,800.
            ['a-live-9', 2648, 'expired'],
            ['a-live-10', 2100, 'unauthorized'],
            // Of a message that did arrive.
            ['a-live-12', 3500, 'expired']
        ],
        // Sent at 1,200, whose second copy it knew at 2,500, and at 3,000, as the second stall ended.
        keptBack: [['a-live-6', 1290], ['a-live-15', 3040]]
    }]
};

describe('the messages of a row that did not arrive', () => {
    it('are each told by what the receiver\'s page did with them, and by the stall they were sent in or after', () => {
        const [row] = computeAlmSevereRunMeasures(toAlmSevereRunRecord(MISSING_RUN)).deliveries
            .filter(({ phase, kind }) => phase === 'bad' && kind === 'live');

        expect(row).toMatchObject({ offered: 15, arrived: 3, canStillArrive: 0 });
        expect(row.missing).toEqual({
            count: 12,
            // The 8th, sent at 1,600.
            neverAdmitted: { count: 1, sentDuringStall: 0, sentBeforeAnyStall: 0, longestSinceStallMs: 100 },
            refused: [
                {
                    reason: 'expired',
                    count: 3,
                    sentDuringStall: 2,
                    sentBeforeAnyStall: 0,
                    longestSinceStallMs: 300,
                    beforeDeadline: 2,
                    longestBeforeDeadlineMs: 152
                },
                {
                    reason: 'unauthorized',
                    count: 1,
                    sentDuringStall: 1,
                    sentBeforeAnyStall: 0,
                    longestSinceStallMs: 'nothing-to-count',
                    beforeDeadline: 1,
                    longestBeforeDeadlineMs: 900
                }
            ],
            keptBack: { count: 2, sentDuringStall: 1, sentBeforeAnyStall: 0, longestSinceStallMs: 0 },
            // The 1st and 4th, sent at 200 and 800, and the 11th, 13th and 14th in the second stall.
            noTrace: { count: 5, sentDuringStall: 3, sentBeforeAnyStall: 2, longestSinceStallMs: 'nothing-to-count' }
        });
    });

    it('are none that can still arrive, which stay counted apart', () => {
        const record = toAlmSevereRunRecord({ ...MISSING_RUN, phaseEnds: [100, 2600, 3000, 3900] });
        const [row] = computeAlmSevereRunMeasures(record).deliveries
            .filter(({ phase, kind }) => phase === 'recovery' && kind === 'live');

        // Sent at 2,600 and 2,800 with deadlines at 3,600 and 3,800.
        expect(row).toMatchObject({ offered: 2, arrived: 0, canStillArrive: 0, missing: { count: 2 } });

        const cutShort = { ...record.phases, tail: { ...record.phases.tail, endsAtEpochMs: at(3700) } };
        const [cut] = computeAlmSevereRunMeasures({ ...record, phases: cutShort }).deliveries
            .filter(({ phase, kind }) => phase === 'recovery' && kind === 'live');
        expect(cut).toMatchObject({ offered: 2, arrived: 0, canStillArrive: 1, missing: { count: 1 } });
    });
});

it('reads a message handed over twice as one arrival, at its earliest time, and one copy received twice', () => {
    const record = toAlmSevereRunRecord(RUN);
    const again = { messageId: 'a-command-2', sender: 'a', kind: 'command', sequence: 2 } as const;
    const { deliveries } = computeAlmSevereRunMeasures({
        ...record,
        players: record.players.map((player) =>
            player.playerId === 'c'
                ? {
                    ...player,
                    arrivals: [{ ...again, atEpochMs: at(1250) }, ...player.arrivals, { ...again, atEpochMs: at(1110) }]
                }
                : player
        )
    });

    // 60, 10 and 5,000 ms.
    expect(deliveries[1]).toMatchObject({ arrived: 3, copiesReceivedTwice: 2, ageMs: { count: 3, median: 60 } });
});

it('has nothing to count in a phase without length', () => {
    const { deliveries, online } = computeAlmSevereRunMeasures(toAlmSevereRunRecord({ ...RUN, phaseEnds: [3000, 3000, 9000, 14_000] }));

    expect(deliveries[5]).toMatchObject({
        phase: 'bad',
        scheduled: 0,
        offered: 0,
        inTimeOverOffered: 'nothing-to-count',
        inTimeOverScheduled: 'nothing-to-count',
        ageMs: NO_AGE
    });
    expect(online.room[1]).toEqual({
        phase: 'bad',
        online: 0,
        offline: 0,
        notJudged: 0,
        onlineOverJudged: 'nothing-to-count'
    });
});

describe('computeAlmSevereAge', () => {
    const upTo = (count: number): readonly number[] => Array.from({ length: count }, (_, index) => count - index);

    it('takes the nearest rank, which 20 samples are the fewest to tell from the largest', () => {
        expect(computeAlmSevereAge(upTo(20))).toEqual({
            kind: 'recorded',
            count: 20,
            median: 10,
            p95: { value: 19, tooFewSamples: false },
            max: 20
        });
        expect(computeAlmSevereAge(upTo(19))).toEqual({
            kind: 'recorded',
            count: 19,
            median: 10,
            p95: { value: 19, tooFewSamples: true },
            max: 19
        });
    });
});
