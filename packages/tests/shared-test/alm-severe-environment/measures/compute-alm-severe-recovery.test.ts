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
    // Slots 20,000 and 21,000: 1 ms above the 50 ms that a slot may have over the settled median of 50 ms.
    20_000: 101,
    20_500: 101,
    21_000: 101,
    21_500: 101,
    // Slot 22,000: exactly at them.
    22_000: 100,
    22_500: 100,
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
                // The two that took longer leave c's median at 50 ms.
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
                toCommandSend(20_900, { b: 151, c: 100 }),
                toCommandSend(21_920, { b: 151, c: 100 }),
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
                settledMedianMs: 50,
                // Nine normal slots, one with a loss, nine more, another loss.
                untilNormal: { kind: 'not-recovered' }
            },
            {
                receiver: 'c',
                kind: 'live',
                settledMedianMs: 50,
                untilNormal: { kind: 'back-to-normal', afterMs: 6000 }
            },
            {
                receiver: 'b',
                kind: 'command',
                settledMedianMs: 100,
                untilNormal: { kind: 'back-to-normal', afterMs: 2000 }
            },
            {
                receiver: 'c',
                kind: 'command',
                settledMedianMs: 100,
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
            .toMatchObject({ settledMedianMs: 'nothing-to-count', untilNormal: { kind: 'not-judged' } });
    });
});

describe('a recovery whose live messages take a little longer than settled ones', () => {
    /** Two live messages a second, 40 ms old for 10 s unless said, and as old as `toAgeMs` says for 20 s of recovery. */
    const computeAfterMs = (toAgeMs: (msSinceReturn: number) => number, toSettledAgeMs = (_sentAt: number) => 40) => {
        const { recovery } = computeAlmSevereRunMeasures(toAlmSevereRunRecord({
            phaseEnds: [10_000, 11_000, 31_000, 40_000],
            networkReturned: 11_000,
            streams: [{
                sender: 'a',
                kind: 'live',
                firstDue: 0,
                intervalMs: 500,
                ends: 31_000,
                sends: Array.from({ length: 62 }, (_, index) => {
                    const sentAt = index * 500;
                    return toLiveSend(sentAt, { b: sentAt < 11_000 ? toSettledAgeMs(sentAt) : toAgeMs(sentAt - 11_000) });
                })
            }],
            players: [{ playerId: 'a' }, { playerId: 'b' }]
        }));
        return recovery.untilNormal.live;
    };

    it('is normal at 50 ms above the settled median, and not at 51', () => {
        expect(computeAfterMs(() => 90)).toEqual({ kind: 'back-to-normal', afterMs: 0 });
        expect(computeAfterMs(() => 91)).toEqual({ kind: 'not-recovered' });
    });

    it('takes the 4 s for which each message is 100 ms late, and no longer', () => {
        expect(computeAfterMs((ms) => ms < 4000 ? 140 : 40)).toEqual({ kind: 'back-to-normal', afterMs: 4000 });
    });

    it('sees a delay of 100 ms on a network of which one settled message in five was as late', () => {
        const toSettledAgeMs = (sentAt: number) => sentAt % 2500 === 0 ? 180 : 40;

        expect(computeAfterMs((ms) => ms < 4000 ? 140 : 40, toSettledAgeMs))
            .toEqual({ kind: 'back-to-normal', afterMs: 4000 });
    });

    it('is not put off by a second now and then whose messages are 30 ms late', () => {
        expect(computeAfterMs((ms) => Math.floor(ms / 1000) % 3 === 0 ? 70 : 40))
            .toEqual({ kind: 'back-to-normal', afterMs: 0 });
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
            // While c is away its commands wait for it, until 9,400. The first after that is 1 ms too old for normal.
            const ageOfC = sentAt > 2000 && sentAt < 9400 ? 9400 - sentAt : sentAt === 10_100 ? 101 : 50;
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
            gaveUp: [{ atEpochMs: at(5000), afterMs: 3000, beforeNetworkReturnedMs: 2050, attempts: 6, cameBackBy: 'trigger' }],
            triggeredReturns: [{
                triggeredAtEpochMs: at(8000),
                gaveUpBeforeNetworkReturned: true,
                cameBackBy: 'trigger',
                untilOnline: { kind: 'online', afterMs: 2000 },
                untilNormal: { live: { kind: 'not-judged' }, command: { kind: 'back-to-normal', afterMs: 3000 } }
            }]
        },
        {
            playerId: 'd',
            disconnections: 2,
            gaveUp: [
                { atEpochMs: at(6000), afterMs: 3500, beforeNetworkReturnedMs: 1050, attempts: 6, cameBackBy: 'send' },
                { atEpochMs: at(30_000), afterMs: 9000, beforeNetworkReturnedMs: -22_950, attempts: 6, cameBackBy: 'not-back' }
            ],
            triggeredReturns: []
        }
    ]);
});

it('says when a send, and not the trigger, brought a triggered page back, or nothing did', () => {
    const toTriggeredBy = (by: 'send' | undefined) => {
        const players = PAST_THE_LIMIT_RUN.players.map((player) => ({
            ...player,
            disconnections: player.playerId === 'c'
                ? player.disconnections?.map((lost) => ({
                    ...lost,
                    back: by === undefined ? undefined : { atEpochMs: at(9300), by }
                }))
                : player.disconnections
        }));
        const { wayBack } = computeAlmSevereRunMeasures(toAlmSevereRunRecord({ ...PAST_THE_LIMIT_RUN, players }));
        return wayBack[2].triggeredReturns.map(({ cameBackBy }) => cameBackBy);
    };

    expect(toTriggeredBy('send')).toEqual(['send']);
    expect(toTriggeredBy(undefined)).toEqual(['not-back']);
});

it.each([[7050, 0, true], [7051, -1, false]])(
    'tells a page that gave up at %i from one still trying as the network returned at 7,050',
    (gaveUpAtMs, beforeNetworkReturnedMs, gaveUpBeforeNetworkReturned) => {
        const players = PAST_THE_LIMIT_RUN.players.map((player) => ({
            ...player,
            disconnections: player.playerId === 'c'
                ? player.disconnections?.map((lost) => ({ ...lost, gaveUpAtEpochMs: at(gaveUpAtMs) }))
                : player.disconnections
        }));
        const { wayBack } = computeAlmSevereRunMeasures(toAlmSevereRunRecord({ ...PAST_THE_LIMIT_RUN, players }));

        expect(wayBack[2].gaveUp).toEqual([expect.objectContaining({ beforeNetworkReturnedMs })]);
        expect(wayBack[2].triggeredReturns).toEqual([expect.objectContaining({ gaveUpBeforeNetworkReturned })]);
    }
);
