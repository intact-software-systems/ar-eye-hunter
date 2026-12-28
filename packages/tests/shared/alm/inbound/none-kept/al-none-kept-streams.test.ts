import { describe, expect, it } from 'vitest';

import type { ALNackRefusedChannel } from '@shared/al-contracts/al-control.ts';
import { AL_NONE_KEPT_DEFAULT_LIMITS, ALNoneKeptStreams } from '@shared/alm/inbound/none-kept/al-none-kept-streams.ts';

import { runNoneKeptRoom } from './none-kept-room-simulation.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
const CADENCE_MS = 100;

function toStream(originPeerId: string, topicId = 'live.pose'): ALNoneKeptStreams.Stream {
    return { originPeerId, channel: { groupRef: ROOM, topicId, typeId: 'pose' } };
}

/** Without a random part in its repeats, unless `random` gives one. */
function createStreams(
    limits: Partial<ALNoneKeptStreams.Limits> = {},
    selfPeerId = 'self',
    random = () => 0
): ALNoneKeptStreams {
    return new ALNoneKeptStreams({ limits: { ...AL_NONE_KEPT_DEFAULT_LIMITS, ...limits }, selfPeerId, random });
}

function toNames(report: ALNackRefusedChannel): string {
    return report.origins.map(({ peerId }) => peerId).join(' ');
}

/** Refuses one copy of each origin at the cadence, looks when it may, and answers every report handed over with its time. */
function refuseSteadily(
    streams: ALNoneKeptStreams,
    input: {
        readonly origins: readonly string[];
        readonly fromMs: number;
        readonly toMs: number;
        /** Absent, 100 ms. */
        readonly cadenceMs?: number;
    }
): readonly (readonly [number, string])[] {
    const told: (readonly [number, string])[] = [];
    for (let nowMs = input.fromMs; nowMs <= input.toMs; nowMs += input.cadenceMs ?? CADENCE_MS) {
        input.origins.forEach((origin) => streams.recordRefused(toStream(origin), { refusedAtMs: nowMs, lateByMs: 110 }));
        const { report } = streams.takeDueReport(nowMs);
        if (report !== undefined) {
            streams.recordTold(report, nowMs);
            told.push([nowMs, toNames(report)]);
        }
    }
    return told;
}

describe('the streams a page keeps none of', () => {
    it('are told once copies were refused for 3 s, with how late the newest refused copy came', () => {
        const streams = createStreams();
        for (let nowMs = 0; nowMs < 3_000; nowMs += CADENCE_MS) {
            streams.recordRefused(toStream('a'), { refusedAtMs: nowMs, lateByMs: 110 });
            expect(streams.takeDueReport(nowMs)).toEqual({ report: undefined, lookAgainAtMs: undefined });
        }
        streams.recordRefused(toStream('a'), { refusedAtMs: 3_000, lateByMs: 140 });

        expect(streams.takeDueReport(3_000).report).toEqual({ ...toStream('a').channel, origins: [{ peerId: 'a', lateByMs: 140 }] });
    });

    it('are not told of on two refused copies, however far apart, and are on the third', () => {
        const streams = createStreams();
        streams.recordRefused(toStream('a'), { refusedAtMs: 0, lateByMs: 110 });
        streams.recordRefused(toStream('a'), { refusedAtMs: 3_000, lateByMs: 110 });
        expect(streams.takeDueReport(3_000).report).toBeUndefined();

        streams.recordRefused(toStream('a'), { refusedAtMs: 3_100, lateByMs: 110 });
        expect(streams.takeDueReport(3_100).report).toBeDefined();
    });

    it('are not told of after a burst of refused copies that a stall let through at once', () => {
        const streams = createStreams();
        for (let copy = 0; copy < 15; copy += 1) {
            streams.recordRefused(toStream('a'), { refusedAtMs: 1_500 + copy, lateByMs: 110 });
        }
        expect(streams.takeDueReport(4_600)).toEqual({ report: undefined, lookAgainAtMs: undefined });
    });

    it('start over when more than 3 s pass between two refused copies', () => {
        const streams = createStreams();
        refuseSteadily(streams, { origins: ['a'], fromMs: 0, toMs: 2_900 });

        expect(refuseSteadily(streams, { origins: ['a'], fromMs: 60_000, toMs: 63_000 })).toEqual([[63_000, 'a']]);
    });

    it('end at a kept value, and a new loss is told after its own 3 s', () => {
        const streams = createStreams();
        refuseSteadily(streams, { origins: ['a'], fromMs: 0, toMs: 2_900 });
        streams.recordKept(toStream('a'));

        expect(refuseSteadily(streams, { origins: ['a'], fromMs: 3_000, toMs: 6_100 })).toEqual([[6_000, 'a']]);
    });

    it('keep one channel of an origin apart from another', () => {
        const streams = createStreams();
        refuseSteadily(streams, { origins: ['a'], fromMs: 0, toMs: 2_900 });
        streams.recordKept(toStream('a', 'live.other'));

        expect(refuseSteadily(streams, { origins: ['a'], fromMs: 3_000, toMs: 3_000 })).toEqual([[3_000, 'a']]);
    });

    it('are told of again after 30 s while the loss lasts', () => {
        expect(refuseSteadily(createStreams(), { origins: ['a'], fromMs: 0, toMs: 64_000 }))
            .toEqual([[3_000, 'a'], [33_000, 'a'], [63_000, 'a']]);
    });

    it('are told of again after 30 s and a random part of 30 s more, drawn at each telling', () => {
        const draws = [0.5, 0, 0.999, 0];
        const streams = createStreams({}, 'self', () => draws.shift()!);

        expect(refuseSteadily(streams, { origins: ['a'], fromMs: 0, toMs: 140_000 }).map(([atMs]) => atMs))
            .toEqual([3_000, 48_000, 78_000, 138_000]);
    });

    it('of one channel are told of in one report, those due later at the next turn a second on', () => {
        const streams = createStreams();
        streams.recordRefused(toStream('a'), { refusedAtMs: -100, lateByMs: 110 });
        expect(refuseSteadily(streams, { origins: ['a', 'b', 'c'], fromMs: 0, toMs: 2_900 })).toEqual([[2_900, 'a']]);
        streams.recordRefused(toStream('b'), { refusedAtMs: 3_000, lateByMs: 120 });
        streams.recordRefused(toStream('c'), { refusedAtMs: 3_000, lateByMs: 130 });
        expect(streams.takeDueReport(3_050)).toEqual({ report: undefined, lookAgainAtMs: 3_900 });

        expect(streams.takeDueReport(3_900)).toEqual({
            report: { ...toStream('b').channel, origins: [{ peerId: 'b', lateByMs: 120 }, { peerId: 'c', lateByMs: 130 }] },
            lookAgainAtMs: undefined
        });
    });

    it('over the limit of one report wait for the next turn, in the same order', () => {
        const streams = createStreams({ originsPerReport: 2 });

        expect(refuseSteadily(streams, { origins: ['e', 'd', 'c', 'b', 'a'], fromMs: 0, toMs: 6_000 }))
            .toEqual([[3_000, 'a b'], [4_000, 'c d'], [5_000, 'e']]);
    });

    it('are named 256 at most in one report by default', () => {
        const origins = Array.from({ length: 300 }, (_, index) => `p${String(index).padStart(4, '0')}`);

        const told = refuseSteadily(createStreams(), { origins, fromMs: 0, toMs: 4_000, cadenceMs: 500 });

        expect(told.map(([atMs, names]) => [atMs, names.split(' ').length])).toEqual([[3_000, 256], [4_000, 44]]);
    });

    it('of two channels take turns, each report naming one channel', () => {
        const streams = createStreams();
        const reports: (readonly [number, string, string])[] = [];
        for (let nowMs = 0; nowMs <= 34_000; nowMs += CADENCE_MS) {
            ['live.pose', 'live.other'].forEach((topicId) =>
                ['a', 'b'].forEach((origin) => streams.recordRefused(toStream(origin, topicId), { refusedAtMs: nowMs, lateByMs: 110 }))
            );
            const { report } = streams.takeDueReport(nowMs);
            if (report !== undefined) {
                streams.recordTold(report, nowMs);
                reports.push([nowMs, report.topicId, toNames(report)]);
            }
        }

        expect(reports).toEqual([
            [3_000, 'live.other', 'a b'],
            [4_000, 'live.pose', 'a b'],
            [33_000, 'live.other', 'a b'],
            [34_000, 'live.pose', 'a b']
        ]);
    });

    it.each<[string, ALNoneKeptStreams.Stream['channel']]>([
        ['another room', { ...toStream('a').channel, groupRef: { ...ROOM, groupId: 'room-2' } }],
        ['another type', { ...toStream('a').channel, typeId: 'other' }]
    ])('of one topic in %s are told of in a report of their own', (_, channel) => {
        const streams = createStreams();
        for (let nowMs = 0; nowMs <= 3_000; nowMs += CADENCE_MS) {
            [toStream('a'), { originPeerId: 'b', channel }].forEach((stream) => streams.recordRefused(stream, { refusedAtMs: nowMs, lateByMs: 110 }));
        }
        const reports = [3_000, 4_000].map((nowMs) => {
            const { report } = streams.takeDueReport(nowMs);
            streams.recordTold(report!, nowMs);
            return report;
        });

        expect(reports).toEqual([
            { ...toStream('a').channel, origins: [{ peerId: 'a', lateByMs: 110 }] },
            { ...channel, origins: [{ peerId: 'b', lateByMs: 110 }] }
        ]);
    });

    it.each<[string, readonly ALNoneKeptStreams.Stream[]]>([
        ['over the limit of one report', [toStream('a'), toStream('b')]],
        ['of a second channel', [toStream('a'), toStream('a', 'live.other')]]
    ])('%s have their turn a second on, with no further refused copy', (_, lost) => {
        const streams = createStreams({ originsPerReport: 1 });
        for (let nowMs = 0; nowMs <= 3_000; nowMs += CADENCE_MS) {
            lost.forEach((stream) => streams.recordRefused(stream, { refusedAtMs: nowMs, lateByMs: 110 }));
        }
        const first = streams.takeDueReport(3_000);
        streams.recordTold(first.report!, 3_000);

        expect(first.lookAgainAtMs).toBe(4_000);
        expect(streams.takeDueReport(4_000)).toEqual({ report: expect.anything(), lookAgainAtMs: undefined });
    });

    it('named in one report are repeated in one, at a time drawn once', () => {
        const draws = [0.5, 0];
        const streams = createStreams({}, 'self', () => draws.shift()!);

        expect(refuseSteadily(streams, { origins: ['a', 'b', 'c'], fromMs: 0, toMs: 50_000 })).toEqual([[3_000, 'a b c'], [48_000, 'a b c']]);
    });

    it('drop a waiting turn whose copies stopped coming', () => {
        const streams = createStreams({ originsPerReport: 1 });
        refuseSteadily(streams, { origins: ['a', 'b'], fromMs: 0, toMs: 3_000 });

        expect(streams.takeDueReport(6_001)).toEqual({ report: undefined, lookAgainAtMs: undefined });
    });

    it('are named in one order that begins after the page itself', () => {
        const page = ['a', 'b', 'c', 'd', 'e'];
        const readOrder = (selfPeerId: string) =>
            refuseSteadily(createStreams({}, selfPeerId), { origins: page.filter((peerId) => peerId !== selfPeerId), fromMs: 0, toMs: 3_000 });

        expect(page.map(readOrder)).toEqual(['b c d e', 'c d e a', 'd e a b', 'e a b c', 'a b c d'].map((names) => [[3_000, names]]));
    });

    it('hold a bounded number, and one that no longer lasts makes room for another', () => {
        const streams = createStreams({ maxStreams: 2 });
        refuseSteadily(streams, { origins: ['a', 'b', 'c'], fromMs: 0, toMs: 3_000 });
        expect(streams.size()).toBe(2);

        const told = refuseSteadily(streams, { origins: ['b', 'c'], fromMs: 3_100, toMs: 9_100 });

        expect(streams.size()).toBe(2);
        expect(told).toEqual([[9_100, 'c']]);
    });

    it.each([1_100, 1_300])('are told of 256 a second when %i of them, more than are held, keep coming', (lost) => {
        const origins = Array.from({ length: lost }, (_, index) => `p${String(index).padStart(4, '0')}`);

        const told = refuseSteadily(createStreams(), { origins, fromMs: 0, toMs: 7_000, cadenceMs: 500 });

        expect(told.map(([atMs, names]) => [atMs, names.split(' ').length])).toEqual([[3_000, 256], [4_000, 256], [5_000, 256], [6_000, 256]]);
    });

    it('stay due while their report is not handed over, and no turn comes before its second is over', () => {
        const streams = createStreams();
        refuseSteadily(streams, { origins: ['a'], fromMs: 0, toMs: 2_900 });
        const looks = [3_000, 3_100, 4_000].map((nowMs) => {
            streams.recordRefused(toStream('a'), { refusedAtMs: nowMs, lateByMs: 110 });
            return streams.takeDueReport(nowMs).report;
        });
        const report = { ...toStream('a').channel, origins: [{ peerId: 'a', lateByMs: 110 }] as const };
        expect(looks).toEqual([report, undefined, report]);

        streams.recordTold(report, 4_000);
        expect(refuseSteadily(streams, { origins: ['a'], fromMs: 4_100, toMs: 35_000 })).toEqual([[34_000, 'a']]);
    });
});

describe('a room in which everybody loses everybody', () => {
    it.each([
        { players: 5, cadenceMs: 100, seeds: [1, 2, 3, 4, 5] },
        { players: 50, cadenceMs: 200, seeds: [1, 2] },
        { players: 200, cadenceMs: 2_000, seeds: [1] }
    ])('of $players players: each pair is told at the second turn, and nearly all are heard within 125 s', ({ players, cadenceMs, seeds }) => {
        for (const seed of seeds) {
            const run = runNoneKeptRoom({ players, senders: 'all', cadenceMs, seed, durationMs: 125_000 });

            expect(run.shortestReportSpacingMs).toBeGreaterThanOrEqual(1_000);
            expect(run.toldPairs).toBe(players * (players - 1));
            expect(run.lastPairToldAtMs).toBeLessThanOrEqual(4_000 + 2 * cadenceMs);
            expect(run.lastSenderHearsFirstMs).toBeLessThanOrEqual(4_000 + 2 * cadenceMs);
            // Ten at once, and ten more refilled within the second.
            expect(run.mostHeardInOneSecond).toBeLessThanOrEqual(20);
            // The limiter can hold back one pair's report three times in a row.
            expect(run.heardPairs / run.toldPairs).toBeGreaterThan(0.999);
        }
    });
});

describe('a room in which a few players are far away', () => {
    it.each([[5, 1], [5, 2], [50, 1], [50, 5], [50, 20], [200, 1], [200, 5], [200, 20]])(
        'of %i players, %i of them far: every sender hears of a lost receiver 4.5 s after the first refused copy',
        (players, farPlayers) => {
            const run = runNoneKeptRoom({ players, senders: 'all', farPlayers, cadenceMs: 100, seed: players + farPlayers, durationMs: 6_000 });

            expect(run.lastSenderHearsFirstMs).toBeLessThanOrEqual(4_500);
        }
    );
});

describe('a room in which everybody loses the one player that sends', () => {
    it.each([5, 50, 200])('of %i players: all of them report in the same second, and the sender hears of all within 125 s', (players) => {
        for (const seed of [1, 2, 3]) {
            const run = runNoneKeptRoom({ players, senders: 'one', cadenceMs: 100, seed, durationMs: 125_000 });

            expect(run.toldPairs).toBe(players - 1);
            expect(run.mostAboutOneSenderInOneSecond).toBe(players - 1);
            // Ten at once, and ten more refilled within the second.
            expect(run.mostHeardInOneSecond).toBeLessThanOrEqual(20);
            expect(run.heardPairs).toBe(players - 1);
            expect(run.lastSenderHearsFirstMs).toBeLessThanOrEqual(3_100);
            expect(run.shortestReportSpacingMs).toBeGreaterThanOrEqual(30_000);
        }
    });
});
