import { describe, expect, it } from 'vitest';

import { ALNoneKeptStreams } from '@shared/alm/inbound/none-kept/al-none-kept-streams.ts';

import { createSeededRandom, runNoneKeptRoom, toHeard, type NoneKeptRoomInput } from './none-kept-room-simulation.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
const POSE: ALNoneKeptStreams.Stream['channel'] = { groupRef: ROOM, topicId: 'live.pose', typeId: 'pose' };

function toStream(originPeerId: string, channel = POSE): ALNoneKeptStreams.Stream {
    return { originPeerId, channel };
}

interface SteadyLoss {
    readonly lost: readonly ALNoneKeptStreams.Stream[];
    readonly fromMs: number;
    readonly toMs: number;
    /** Absent, 100 ms. */
    readonly cadenceMs?: number;
}

interface Told {
    readonly atMs: number;
    readonly topicId: string;
    readonly peerIds: readonly string[];
}

/** Refuses one copy of each stream at the cadence, in the order given, and hands every report over. */
function refuseSteadily(streams: ALNoneKeptStreams, { lost, fromMs, toMs, cadenceMs = 100 }: SteadyLoss): readonly Told[] {
    const told: Told[] = [];
    for (let atMs = fromMs; atMs <= toMs; atMs += cadenceMs) {
        for (const stream of lost) {
            const report = streams.recordRefused(stream, { refusedAtMs: atMs, lateByMs: 110 });
            if (report !== undefined) {
                streams.recordTold(report, atMs);
                told.push({ atMs, topicId: report.topicId, peerIds: report.origins.map(({ peerId }) => peerId) });
            }
        }
    }
    return told;
}

function toTimes(told: readonly Told[]): readonly number[] {
    return told.map(({ atMs }) => atMs);
}

describe('the streams a page keeps none of', () => {
    it('are told once copies were refused for 3 s, with how late the newest refused copy came', () => {
        const streams = new ALNoneKeptStreams(() => 0);
        expect(refuseSteadily(streams, { lost: [toStream('a')], fromMs: 0, toMs: 2_900 })).toEqual([]);

        expect(streams.recordRefused(toStream('a'), { refusedAtMs: 3_000, lateByMs: 140 }))
            .toEqual({ ...POSE, origins: [{ peerId: 'a', lateByMs: 140 }] });
    });

    it('are not told of on two refused copies, however far apart, and are on the third', () => {
        const streams = new ALNoneKeptStreams(() => 0);

        expect(refuseSteadily(streams, { lost: [toStream('a')], fromMs: 0, toMs: 3_000, cadenceMs: 3_000 })).toEqual([]);
        expect(streams.recordRefused(toStream('a'), { refusedAtMs: 3_100, lateByMs: 110 })).toBeDefined();
    });

    it('are not told of after a burst of refused copies that a stall let through at once', () => {
        const streams = new ALNoneKeptStreams(() => 0);

        expect(refuseSteadily(streams, { lost: [toStream('a')], fromMs: 1_500, toMs: 1_515, cadenceMs: 1 })).toEqual([]);
        // Nor is it named with another sender 3 s after its first copy: the refused copies themselves span a loss.
        const told = refuseSteadily(streams, { lost: [toStream('b')], fromMs: 1_510, toMs: 4_510 });

        expect(told).toEqual([{ atMs: 4_510, topicId: 'live.pose', peerIds: ['b'] }]);
    });

    it('start over when more than 3 s pass between two refused copies', () => {
        const streams = new ALNoneKeptStreams(() => 0);
        refuseSteadily(streams, { lost: [toStream('a')], fromMs: 0, toMs: 2_900 });

        expect(toTimes(refuseSteadily(streams, { lost: [toStream('a')], fromMs: 5_901, toMs: 9_001 }))).toEqual([8_901]);
    });

    it('end at a kept value, and a new loss is told after its own 3 s', () => {
        const streams = new ALNoneKeptStreams(() => 0);
        refuseSteadily(streams, { lost: [toStream('a')], fromMs: 0, toMs: 2_900 });
        streams.recordKept(toStream('a'));

        expect(toTimes(refuseSteadily(streams, { lost: [toStream('a')], fromMs: 3_000, toMs: 6_100 }))).toEqual([6_000]);
    });

    it('are never told of within 3 s of a kept value, nor on fewer than three copies, nor twice in one second', () => {
        for (let seed = 1; seed <= 200; seed += 1) {
            expect(runRandomArrivals(seed)).toEqual([]);
        }
    });

    it('leave out a sender that stopped, though another one goes on', () => {
        const streams = new ALNoneKeptStreams(() => 0);
        const [goesOn, stops] = [toStream('goes-on'), toStream('stops')];
        refuseSteadily(streams, { lost: [goesOn, stops], fromMs: 0, toMs: 10_000 });

        const told = refuseSteadily(streams, { lost: [goesOn], fromMs: 10_100, toMs: 70_000 });

        expect(told.map(({ atMs, peerIds }) => [atMs, peerIds])).toEqual([[33_000, ['goes-on']], [63_000, ['goes-on']]]);
    });

    it('are told of again after 30 s and a random part of 30 s more, drawn at each telling', () => {
        const draws = [0.5, 0, 0.999, 0];
        const streams = new ALNoneKeptStreams(() => draws.shift()!);

        expect(toTimes(refuseSteadily(streams, { lost: [toStream('a')], fromMs: 0, toMs: 140_000 }))).toEqual([3_000, 48_000, 78_000, 138_000]);
    });

    it('of one channel that are due when the turn comes are told of in one report, and repeat together', () => {
        const draws = [0, 0.5, 0];
        const streams = new ALNoneKeptStreams(() => draws.shift()!);

        const told = refuseSteadily(streams, { lost: [toStream('a'), toStream('b'), toStream('c')], fromMs: 0, toMs: 50_000 });

        // The turn is free for the first one due, and the next is a second later.
        expect(told.map(({ atMs, peerIds }) => [atMs, [...peerIds].sort().join(' ')])).toEqual([[3_000, 'a'], [4_000, 'b c'], [33_000, 'a'], [49_000, 'b c']]);
    });

    it.each<[string, ALNoneKeptStreams.Stream['channel']]>([
        ['on another topic', { ...POSE, topicId: 'live.other' }],
        ['of another type', { ...POSE, typeId: 'other' }],
        ['in another room', { ...POSE, groupRef: { ...ROOM, groupId: 'room-2' } }]
    ])('%s are told of in a report of their own, a second on', (_, channel) => {
        const streams = new ALNoneKeptStreams(() => 0);
        const reports = [];
        for (let atMs = 0; atMs <= 4_500; atMs += 100) {
            for (const stream of [toStream('a'), toStream('b', channel)]) {
                const report = streams.recordRefused(stream, { refusedAtMs: atMs, lateByMs: 110 });
                if (report !== undefined) {
                    streams.recordTold(report, atMs);
                    reports.push([atMs, report]);
                }
            }
        }

        expect(reports).toEqual([
            [3_000, { ...POSE, origins: [{ peerId: 'a', lateByMs: 110 }] }],
            [4_000, { ...channel, origins: [{ peerId: 'b', lateByMs: 110 }] }]
        ]);
    });

    it.each([300, 1_300])('are all told of when they are %i, 256 at most in one report and one report a second', (senders) => {
        const lost = Array.from({ length: senders }, (_, index) => toStream(`p${index}`));

        const told = refuseSteadily(new ALNoneKeptStreams(() => 0), { lost, fromMs: 0, toMs: 9_000, cadenceMs: 500 });

        expect(new Set(told.flatMap(({ peerIds }) => peerIds)).size).toBe(senders);
        expect(Math.max(...told.map(({ peerIds }) => peerIds.length))).toBe(256);
        expect(toTimes(told)).toEqual(told.map((_, index) => 3_000 + index * 1_000));
    });

    it('stay due while their report is not handed over, and are tried once a second', () => {
        const streams = new ALNoneKeptStreams(() => 0);
        const tried: number[] = [];
        for (let atMs = 0; atMs <= 40_000; atMs += 100) {
            const report = streams.recordRefused(toStream('a'), { refusedAtMs: atMs, lateByMs: 110 });
            if (report !== undefined) {
                tried.push(atMs);
            }
            if (report !== undefined && atMs >= 5_000) {
                streams.recordTold(report, atMs);
            }
        }

        expect(tried).toEqual([3_000, 4_000, 5_000, 35_000]);
    });
});

/** What a run of random arrivals of four senders on two channels breaks of the rule; empty for a run that keeps it. */
function runRandomArrivals(seed: number): readonly string[] {
    const random = createSeededRandom(seed);
    const streams = new ALNoneKeptStreams(random);
    const refusedSinceKept = new Map<string, readonly number[]>();
    const broken: string[] = [];
    let lastReportAtMs = Number.NEGATIVE_INFINITY;
    let atMs = 0;
    for (let arrival = 0; arrival < 600; arrival += 1) {
        atMs += Math.floor(random() * 100);
        const topicId = `live.${Math.floor(random() * 2)}`;
        const stream = toStream(`p${Math.floor(random() * 4)}`, { ...POSE, topicId });
        const key = `${stream.originPeerId} ${topicId}`;
        if (random() < 0.01) {
            streams.recordKept(stream);
            refusedSinceKept.set(key, []);
            continue;
        }
        refusedSinceKept.set(key, [...refusedSinceKept.get(key) ?? [], atMs]);
        const report = streams.recordRefused(stream, { refusedAtMs: atMs, lateByMs: 110 });
        if (report === undefined) {
            continue;
        }
        streams.recordTold(report, atMs);
        if (atMs - lastReportAtMs < 1_000) {
            broken.push(`seed ${seed}: two reports within ${atMs - lastReportAtMs} ms`);
        }
        lastReportAtMs = atMs;
        for (const { peerId } of report.origins) {
            const copies = refusedSinceKept.get(`${peerId} ${report.topicId}`) ?? [];
            if (copies.length < 3 || copies.at(-1)! - copies[0]! < 3_000) {
                broken.push(`seed ${seed}: ${peerId} told of on ${copies.length} copies over ${copies.at(-1)! - copies[0]!} ms`);
            }
        }
    }
    return lastReportAtMs === Number.NEGATIVE_INFINITY ? [`seed ${seed}: no report at all`] : broken;
}

const SEEDS_BY_PLAYERS: Readonly<Record<number, readonly number[]>> = { 5: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50: [1, 2, 3, 4, 5], 200: [1] };
/** Of how many players how many are far: these lose everybody, and everybody loses them. */
const ROOMS = [[5, 1], [5, 2], [5, 5], [50, 1], [50, 5], [50, 20], [50, 50], [200, 1], [200, 5], [200, 20], [200, 200]] as const;

interface LongestTimes {
    /** From the first refused copy in the room until the last sender hears of its first lost receiver. */
    readonly lastSenderHearsFirstMs: number;
    /** The same until the last pair is told of on its last channel. */
    readonly lastPairToldAtMs: number;
}

function runEverybodySends(input: Pick<NoneKeptRoomInput, 'players' | 'farPlayers' | 'channels' | 'cadenceMs'>): LongestTimes {
    const runs = SEEDS_BY_PLAYERS[input.players]!.map((seed) => runNoneKeptRoom({ ...input, senders: 'all', seed, durationMs: 5_500 }));
    return {
        lastSenderHearsFirstMs: Math.max(...runs.map((run) => run.lastSenderHearsFirstMs)),
        lastPairToldAtMs: Math.max(...runs.map((run) => run.lastPairToldAtMs))
    };
}

describe('a room in which everybody sends', { timeout: 20_000 }, () => {
    it.each(ROOMS)(
        'of %i players, %i of them far, ten values a second: every sender hears within 4.11 s, every pair is told of within 4.17 s',
        (players, farPlayers) => {
            const longest = runEverybodySends({ players, farPlayers, cadenceMs: 100 });

            expect(longest.lastSenderHearsFirstMs).toBeLessThanOrEqual(4_110);
            expect(longest.lastPairToldAtMs).toBeLessThanOrEqual(4_170);
        }
    );

    it.each(ROOMS)('of %i players, %i of them far, two channels: the second is told of within 5.18 s', (players, farPlayers) => {
        const longest = runEverybodySends({ players, farPlayers, channels: 2, cadenceMs: 100 });

        expect(longest.lastSenderHearsFirstMs).toBeLessThanOrEqual(4_110);
        expect(longest.lastPairToldAtMs).toBeLessThanOrEqual(5_180);
    });

    it.each(ROOMS)(
        'of %i players, %i of them far, one value a second: every sender hears within 5.07 s, every pair is told of within 5.1 s',
        (players, farPlayers) => {
            const longest = runEverybodySends({ players, farPlayers, cadenceMs: 1_000 });

            expect(longest.lastSenderHearsFirstMs).toBeLessThanOrEqual(5_070);
            expect(longest.lastPairToldAtMs).toBeLessThanOrEqual(5_100);
        }
    );

    it.each([
        { players: 5, cadenceMs: 100, reports: 7, lastPairHeardAtMs: 4_110 },
        { players: 50, cadenceMs: 200, reports: 8, lastPairHeardAtMs: 64_300 },
        { players: 200, cadenceMs: 1_000, reports: 11, lastPairHeardAtMs: 65_100 }
    ])('of $players players that all lose each other: all are heard, and in 125 s a page sends $reports reports at most, a second apart', (expected) => {
        const { players, cadenceMs, reports, lastPairHeardAtMs } = expected;
        const run = runNoneKeptRoom({ players, senders: 'all', cadenceMs, seed: 1, durationMs: 125_000 });

        expect(run.shortestReportSpacingMs).toBeGreaterThanOrEqual(1_000);
        expect(run.mostReportsOfOnePage).toBeLessThanOrEqual(reports);
        expect([run.toldPairs, run.heardPairs]).toEqual([players * (players - 1), players * (players - 1)]);
        expect(run.lastPairHeardAtMs).toBeLessThanOrEqual(lastPairHeardAtMs);
        // The server's limiter passes ten at once, and ten more refilled within the second.
        expect(run.mostHeardInOneSecond).toBeLessThanOrEqual(20);
    });
});

describe('a page that loses three channels of one sender', () => {
    it.each([6_000, 8_000, 10_000, 15_000])('and keeps a value of each every %i ms: the sender hears each of its reports', (keptEveryMs) => {
        const streams = new ALNoneKeptStreams(createSeededRandom(1));
        const channels = [0, 1, 2].map((index) => toStream('sender', { ...POSE, topicId: `live.${index}` }));
        const told: { readonly atMs: number; readonly receiver: number; }[] = [];
        for (let atMs = 0; atMs <= 300_000; atMs += 100) {
            if (atMs % keptEveryMs === 0) {
                channels.forEach((stream) => streams.recordKept(stream));
                continue;
            }
            told.push(...refuseSteadily(streams, { lost: channels, fromMs: atMs, toMs: atMs }).map(() => ({ atMs, receiver: 0 })));
        }

        // Each channel is told of again after each kept value.
        expect(told.length).toBeGreaterThanOrEqual(3 * Math.floor(300_000 / keptEveryMs) - 3);
        expect(toHeard(told)).toEqual(told);
    });
});

describe('a room in which everybody loses the one player that sends', () => {
    it.each([5, 50, 200])('of %i players: all of them report in the same second, and the sender hears of all', (players) => {
        for (const seed of [1, 2, 3]) {
            const run = runNoneKeptRoom({ players, senders: 'one', cadenceMs: 100, seed, durationMs: 125_000 });

            expect(run.mostAboutOneSenderInOneSecond).toBe(players - 1);
            expect(run.mostHeardInOneSecond).toBeLessThanOrEqual(20);
            expect([run.toldPairs, run.heardPairs]).toEqual([players - 1, players - 1]);
            expect(run.lastSenderHearsFirstMs).toBeLessThanOrEqual(3_030);
            expect(run.lastPairHeardAtMs).toBeLessThanOrEqual(63_200);
            expect(run.shortestReportSpacingMs).toBeGreaterThanOrEqual(30_000);
        }
    });
});
