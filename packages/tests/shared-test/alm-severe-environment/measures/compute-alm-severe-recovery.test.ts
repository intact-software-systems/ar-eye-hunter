import { describe, expect, it } from 'vitest';

import { computeAlmSevereRunMeasures } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/measures/compute-alm-severe-run-measures.ts';

import { at, toAlmSevereRunRecord, type TestRun, type TestSend } from './alm-severe-run-record-fixture.ts';

function toLiveSend(sentAt: number, agesMs: Readonly<Record<string, number>>): TestSend {
    return { at: sentAt, deadline: sentAt + 1000, arrivals: toArrivals(sentAt, agesMs) };
}

function toCommandSend(sentAt: number, agesMs: Readonly<Record<string, number>>): TestSend {
    return { at: sentAt, deadline: sentAt + 30_000, arrivals: toArrivals(sentAt, agesMs) };
}

function toArrivals(sentAt: number, agesMs: Readonly<Record<string, number>>): Readonly<Record<string, number>> {
    return Object.fromEntries(Object.entries(agesMs).map(([player, ageMs]) => [player, sentAt + ageMs]));
}

/** The live messages of c in the recovery whose age is not 50 ms; b's are, but for the two it never gets. */
const LIVE_AGES_OF_C: Readonly<Record<number, number>> = {
    // Slots 20,000 and 21,000: just above the settled range of 60 ms.
    20_000: 61,
    20_500: 61,
    21_000: 61,
    21_500: 61,
    // Slot 22,000: exactly the range.
    22_000: 60,
    22_500: 60,
    // Slot 28,000: a median of 50 beside one that came long after.
    28_500: 5000
};
/** In c's slot 25,000 one never arrives, in b's 29,000 and 39,000. */
const LIVE_LOST = { b: [29_500, 39_000], c: [25_500] };

function toRecoveryLiveSend(sentAt: number): TestSend {
    return toLiveSend(sentAt, {
        ...(LIVE_LOST.b.includes(sentAt) ? {} : { b: 50 }),
        ...(LIVE_LOST.c.includes(sentAt) ? {} : { c: LIVE_AGES_OF_C[sentAt] ?? 50 })
    });
}

/** Settled for 10 s, bad for 10 s with nothing sent, and 20 s of recovery. */
const RUN: TestRun = {
    phaseEnds: [10_000, 20_000, 40_000, 70_000],
    networkReturned: 20_000,
    streams: [
        {
            sender: 'a',
            kind: 'live',
            firstDue: 0,
            intervalMs: 500,
            ends: 40_000,
            sends: [
                // Of 20 ages the 19th is the 95th percentile: 60 ms for c.
                toLiveSend(0, { b: 50, c: 900 }),
                toLiveSend(500, { b: 50, c: 60 }),
                ...Array.from({ length: 18 }, (_, index) => toLiveSend(1000 + index * 500, { b: 50, c: 50 })),
                ...Array.from({ length: 40 }, (_, index) => toRecoveryLiveSend(20_000 + index * 500))
            ]
        },
        {
            sender: 'a',
            kind: 'command',
            firstDue: 900,
            intervalMs: 1000,
            ends: 40_000,
            sends: [
                ...Array.from({ length: 9 }, (_, index) => toCommandSend(900 + index * 1000, { b: 100, c: 100 })),
                // Paced so that none leaves in slot 24,000.
                toCommandSend(20_900, { b: 101, c: 100 }),
                toCommandSend(21_920, { b: 101, c: 100 }),
                toCommandSend(22_940, { b: 100, c: 100 }),
                toCommandSend(23_960, { b: 100, c: 100 }),
                ...Array.from({ length: 15 }, (_, index) => toCommandSend(25_010 + index * 1010, { b: 100, c: 100 }))
            ]
        }
    ],
    players: [{ playerId: 'a' }, { playerId: 'b' }, { playerId: 'c' }]
};

describe('the time until back to normal', () => {
    it('is that of the first ten slots in a row, and the room\'s that of its slowest receiver', () => {
        const { recovery } = computeAlmSevereRunMeasures(toAlmSevereRunRecord(RUN));

        expect(recovery.receivers).toEqual([
            {
                receiver: 'b',
                kind: 'live',
                settledP95Ms: { value: 50, tooFewSamples: false },
                // Nine normal slots, one with a loss, nine more, another loss.
                untilNormal: { kind: 'not-recovered' }
            },
            {
                receiver: 'c',
                kind: 'live',
                settledP95Ms: { value: 60, tooFewSamples: false },
                untilNormal: { kind: 'back-to-normal', afterMs: 6000 }
            },
            {
                receiver: 'b',
                kind: 'command',
                settledP95Ms: { value: 100, tooFewSamples: true },
                untilNormal: { kind: 'back-to-normal', afterMs: 2000 }
            },
            {
                receiver: 'c',
                kind: 'command',
                settledP95Ms: { value: 100, tooFewSamples: true },
                // The slot at 24,000 in which nothing was due to leave neither counts nor breaks the row.
                untilNormal: { kind: 'back-to-normal', afterMs: 0 }
            }
        ]);
        expect(recovery.untilNormal).toEqual({
            live: { kind: 'not-recovered' },
            command: { kind: 'back-to-normal', afterMs: 2000 }
        });
    });

    it('breaks the row at a slot in which a due command was not offered', () => {
        const [live, command] = RUN.streams;
        const { recovery } = computeAlmSevereRunMeasures(toAlmSevereRunRecord({
            ...RUN,
            // The sends of 25,010 to 27,030 wait for a connection, so slots 24,000 to 27,000 are empty.
            streams: [live, { ...command, sends: command.sends.filter(({ at: sentAt }) => sentAt < 25_000 || sentAt > 28_000) }]
        }));

        expect(recovery.receivers[3].untilNormal).toEqual({ kind: 'back-to-normal', afterMs: 8000 });
    });

    it('breaks the row while one publisher is silent, though another\'s messages keep arriving', () => {
        const [, command] = RUN.streams;
        // Player d sends as a does, but nothing between 20,000 and 30,000; c hears both.
        const silent = { ...command, sender: 'd', sends: command.sends.filter(({ at: sentAt }) => sentAt < 20_000 || sentAt > 30_000) };
        const { recovery } = computeAlmSevereRunMeasures(toAlmSevereRunRecord({
            ...RUN,
            streams: [command, silent],
            players: [...RUN.players, { playerId: 'd' }]
        }));

        // The one due at 29,900 leaves at 30,060, within its pace; the one due at 28,900 never does.
        expect(recovery.receivers.find(({ receiver }) => receiver === 'c')?.untilNormal)
            .toEqual({ kind: 'back-to-normal', afterMs: 9000 });
    });

    it('cannot be told while a message of those slots can still arrive, or without a settled range', () => {
        const [, command] = RUN.streams;
        const undecided = { ...toCommandSend(22_940, { b: 100 }), deadline: 70_001 };
        const withUndecided = computeAlmSevereRunMeasures(toAlmSevereRunRecord({
            ...RUN,
            streams: [{ ...command, sends: command.sends.map((send) => send.at === 22_940 ? undecided : send) }]
        }));
        const withoutSettled = computeAlmSevereRunMeasures(toAlmSevereRunRecord({
            ...RUN,
            streams: [{ ...command, sends: command.sends.filter((send) => send.at > 20_000) }]
        }));

        expect(withUndecided.recovery.receivers.map(({ untilNormal }) => untilNormal))
            .toEqual([{ kind: 'back-to-normal', afterMs: 2000 }, { kind: 'not-judged' }]);
        expect(withUndecided.recovery.untilNormal).toEqual({ live: { kind: 'not-judged' }, command: { kind: 'not-judged' } });
        expect(withoutSettled.recovery.receivers[1])
            .toMatchObject({ settledP95Ms: 'nothing-to-count', untilNormal: { kind: 'not-judged' } });
    });
});

/** Past the limit: c gives up at 5,000 and is called back at 8,000, 950 ms after the network returned. */
const PAST_THE_LIMIT_RUN: TestRun = {
    phaseEnds: [1000, 7050, 22_000, 52_000],
    networkReturned: 7050,
    streams: [{
        sender: 'a',
        kind: 'command',
        firstDue: 100,
        intervalMs: 1000,
        ends: 22_000,
        sends: Array.from({ length: 22 }, (_, index) => {
            const sentAt = 100 + index * 1000;
            // While c is away its commands wait for it, until 9,400. The first after that is 1 ms above the range.
            const ageOfC = sentAt > 2000 && sentAt < 9400 ? 9400 - sentAt : sentAt === 10_100 ? 51 : 50;
            return toCommandSend(sentAt, { b: 50, c: ageOfC, d: 50 });
        })
    }],
    players: [
        { playerId: 'a' },
        {
            playerId: 'b',
            disconnections: [{
                atEpochMs: at(3000),
                reason: 'clock-lost',
                attempts: 2,
                gaveUpAtEpochMs: undefined,
                triggeredAtEpochMs: undefined,
                back: { atEpochMs: at(3600), by: 'itself' }
            }]
        },
        {
            playerId: 'c',
            connected: [[0, 2000], [9300, 52_000]],
            disconnections: [{
                atEpochMs: at(2000),
                reason: 'clock-lost',
                attempts: 6,
                gaveUpAtEpochMs: at(5000),
                triggeredAtEpochMs: at(8000),
                back: { atEpochMs: at(9300), by: 'trigger' }
            }]
        },
        {
            playerId: 'd',
            disconnections: [
                {
                    atEpochMs: at(2500),
                    reason: 'clock-lost',
                    attempts: 6,
                    gaveUpAtEpochMs: at(6000),
                    triggeredAtEpochMs: undefined,
                    back: { atEpochMs: at(6500), by: 'send' }
                },
                {
                    atEpochMs: at(21_000),
                    reason: 'clock-lost',
                    attempts: 6,
                    gaveUpAtEpochMs: at(30_000),
                    triggeredAtEpochMs: undefined,
                    back: undefined
                }
            ]
        }
    ]
};

it('keeps past the limit apart: that a page gave up, and how long its triggered return took', () => {
    const { wayBack } = computeAlmSevereRunMeasures(toAlmSevereRunRecord(PAST_THE_LIMIT_RUN));

    expect(wayBack).toEqual([
        { playerId: 'a', disconnections: 0, gaveUp: [], triggeredReturns: [] },
        { playerId: 'b', disconnections: 1, gaveUp: [], triggeredReturns: [] },
        {
            playerId: 'c',
            disconnections: 1,
            gaveUp: [{ atEpochMs: at(5000), afterMs: 3000, attempts: 6, cameBackBy: 'trigger' }],
            triggeredReturns: [{
                triggeredAtEpochMs: at(8000),
                untilOnline: { kind: 'online', afterMs: 2000 },
                untilNormal: { live: { kind: 'not-judged' }, command: { kind: 'back-to-normal', afterMs: 3000 } }
            }]
        },
        {
            playerId: 'd',
            disconnections: 2,
            gaveUp: [
                { atEpochMs: at(6000), afterMs: 3500, attempts: 6, cameBackBy: 'send' },
                { atEpochMs: at(30_000), afterMs: 9000, attempts: 6, cameBackBy: 'not-back' }
            ],
            triggeredReturns: []
        }
    ]);
});
