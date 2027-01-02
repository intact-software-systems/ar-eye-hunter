import { describe, expect, it } from 'vitest';

import type {
    PublicationWorkloadChurnerCycleResults,
    PublicationWorkloadChurnerResults
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/decode-publication-workload-churner-figures.ts';
import type { PublicationWorkloadPublisherResults } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/decode-publication-workload-publisher-figures.ts';
import type { PublicationWorkloadSubscriberResults } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/decode-publication-workload-subscriber-figures.ts';
import {
    toPublicationWorkloadFigures,
    type PublicationWorkloadRoomResults,
    type PublicationWorkloadRun
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/to-publication-workload-figures.ts';
import type { PublicationWorkloadParameters } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/validate-publication-workload-parameters.ts';
import {
    AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS,
    AL_PUBLICATION_FIGURE_PERCENT_BOUNDS
} from '@shared/alm/outbound/publication/al-outbound-publication-figures.ts';
import type { ALOutboundPublicationStageReport } from '@shared/alm/outbound/publication/al-outbound-publication-stage.ts';
import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { BoundedHistogram } from '@shared/measurement/bounded-histogram.ts';

import { toArrivalRow, toArrivalRows } from './publication-workload-arrival-rows.ts';

const GROUP = { applicationId: 'workload-app', workspaceId: 'workload-workspace', groupId: 'workload-room' };
const SECOND_GROUP = { ...GROUP, groupId: 'workload-room-2' };

/** One room of three agents, one of them sending every 500 ms for 30 seconds on rtc: 30,000 / 500 = 60 frames. */
const POINT: PublicationWorkloadParameters = {
    groups: [GROUP],
    participantCount: 3,
    publisherCount: 1,
    carrier: 'rtc',
    publishIntervalMs: 500,
    windowMs: 30_000,
    publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
    payloadBytes: 256,
    ttlMs: 5_000,
    minReceiveRatio: 0.95,
    minSendSuccessRatio: 0.95,
    readyTimeoutMs: 45_000,
    arrival: { kind: 'together' },
    loss: { kind: 'none' },
    churn: { kind: 'none' },
    topic: { kind: 'room' },
    subscriberAlmDiagnostics: false,
    lateness: { kind: 'not-measured' },
    topology: { kind: 'not-checked' },
    clock: { kind: 'own' }
};

/**
 * Sixty iterations of one send each, 59 of them submitted. The loop's own rate for them over 30,260 ms is its 59
 * intervals: 59 x 1,000 / 30,260, to four places.
 */
const LOOP_RESULT = {
    commandId: 'publication-workload-publish',
    iterations: 60,
    childResultCount: 60,
    passed: 59,
    failed: 1,
    cancelled: false,
    pacing: {
        requestedIntervalMs: 500,
        requestedRateHz: 2,
        plannedIterations: 60,
        completedIterations: 60,
        elapsedMs: 30_260,
        achievedRateHz: 1.9498
    },
    results: []
};

const PUBLICATION_STAGE = {
    lanes: 1,
    streams: 1,
    staged: 0,
    stagedBytes: 0,
    limits: { maxStreams: 64, maxStagedValues: 1_000, maxStagedBytes: 4_194_304 },
    counters: { staged: 59, superseded: 0, expired: 0, refused: 0, cancelled: 0, admitted: 59, deferred: 0 },
    figures: {
        selectionAgeMs: {
            upperBounds: AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS,
            bucketCounts: [0, 0, 0, 0, 0, 30, 29, 0, 0, 0, 0, 0, 0, 0, 0, 0],
            count: 59,
            sum: 3_100,
            min: 22,
            max: 98
        },
        selectionToAdmissionMs: {
            upperBounds: AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS,
            bucketCounts: [50, 9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
            count: 59,
            sum: 40,
            min: 0,
            max: 2
        },
        drainMessagesPercent: {
            upperBounds: AL_PUBLICATION_FIGURE_PERCENT_BOUNDS,
            bucketCounts: [0, 59, 0, 0, 0, 0, 0],
            count: 59,
            sum: 737.5,
            min: 12.5,
            max: 12.5
        },
        drainBytesPercent: {
            upperBounds: AL_PUBLICATION_FIGURE_PERCENT_BOUNDS,
            bucketCounts: [59, 0, 0, 0, 0, 0, 0],
            count: 59,
            sum: 23.6,
            min: 0.4,
            max: 0.4
        },
        submittedOpportunities: 59,
        missedOpportunities: 0,
        unrecordedSamples: 0
    }
} satisfies ALOutboundPublicationStageReport;

const STATS_RESULT = { status: 'ready', rallar: { connected: true, alm: { publication: PUBLICATION_STAGE } } };

/**
 * The age buckets end at 1, 2, 5, 10, 20, 50, 100, 200 and 500 ms and on. Sixty samples: 4 up to 5 ms, 20 up to 10,
 * 28 up to 20, 5 up to 50, 2 up to 100 and 1 up to 200. Rank 30 lies in (10, 20], rank 57 in (20, 50] and rank 60 in
 * (100, 200], which the largest sample ends at 140.
 */
const FIRST_AGE_MS = {
    upperBounds: AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS,
    bucketCounts: [0, 0, 4, 20, 28, 5, 2, 1, 0, 0, 0, 0, 0, 0, 0, 0],
    count: 60,
    sum: 870,
    min: 3,
    max: 140
} satisfies BoundedHistogram;

/**
 * Fifty-seven samples: 10 up to 10 ms, 30 up to 20, 12 up to 50, 4 up to 100 and 1 up to 500. Rank 29 lies in
 * (10, 20], rank 55 in (50, 100] and rank 57 in (200, 500], which the largest sample ends at 420.
 */
const SECOND_AGE_MS = {
    upperBounds: AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS,
    bucketCounts: [0, 0, 0, 10, 30, 12, 4, 0, 1, 0, 0, 0, 0, 0, 0, 0],
    count: 57,
    sum: 1_480,
    min: 6,
    max: 420
} satisfies BoundedHistogram;

const NO_AGE_MS = {
    upperBounds: AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS,
    bucketCounts: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    count: 0,
    sum: 0,
    min: null,
    max: null
} satisfies BoundedHistogram;

function toReceivedResult(observed: number, ageMs: ApiJsonObject, unrecordedSamples: number): ApiJsonObject {
    return {
        typeId: 'publication-workload.frame',
        count: 57,
        observed,
        absent: false,
        sampleAge: { from: 'sentAtEpochMs', ageMs, unrecordedSamples },
        received: []
    };
}

/** Twelve samples, all above 5 and up to 10 ms. */
const AGES_UP_TO_10_MS = {
    upperBounds: AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS,
    bucketCounts: [0, 0, 0, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    count: 12,
    sum: 96,
    min: 6,
    max: 10
} satisfies BoundedHistogram;

/** Eight samples: seven above 50 and up to 100 ms, and one above 200 and up to 500. */
const AGES_ABOVE_50_MS = {
    upperBounds: AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS,
    bucketCounts: [0, 0, 0, 0, 0, 0, 7, 0, 1, 0, 0, 0, 0, 0, 0, 0],
    count: 8,
    sum: 945,
    min: 60,
    max: 420
} satisfies BoundedHistogram;

/** The session of every publisher's page here: a point with no churn reads no publisher's session. */
const PUBLISHER_SESSION = 'session-publisher';

/** What an agent of a point on its agents' own clocks leaves of a clock: it measured none. */
const NO_CLOCK = { before: undefined, after: undefined };

const CONNECT_RESULT = { status: 'connected', connection: 'publication-workload-publisher', sessionId: PUBLISHER_SESSION };

/**
 * A subscriber whose page logged one copy each of frames 1 to its count's `observed`, from the one publisher: the
 * copies its count saw, so none is left out and none is a duplicate.
 */
function toSubscriber(agentId: string, received: ApiJsonValue | undefined): PublicationWorkloadSubscriberResults {
    const observed = isApiJsonObject(received) && typeof received.observed === 'number' ? received.observed : 0;
    return { agentId, received, arrivals: toArrivalRows(agentId, PUBLISHER_SESSION, Math.max(0, Math.floor(observed))), clock: NO_CLOCK };
}

const PUBLISHER: PublicationWorkloadPublisherResults = {
    agentId: 'agent-1',
    connect: CONNECT_RESULT,
    loop: LOOP_RESULT,
    stats: STATS_RESULT,
    lossRelease: undefined,
    eventRows: undefined,
    clock: NO_CLOCK
};

/** The conformance lane's seeded loss: a quarter of the frames, from seed 7, which drops 18 of 60 frames on ws. */
const QUARTER_LOSS = { kind: 'seeded', ratio: 0.25, seed: 7 } as const;

const WS_LOSS_POINT: PublicationWorkloadParameters = { ...POINT, carrier: 'ws', loss: QUARTER_LOSS };

/** The value of a loss release's result: the fault's totals, of which a loss only ever drops. */
function toLossReleaseResult(drop: number): ApiJsonObject {
    return {
        faultId: 'publication-workload-loss',
        injected: true,
        acted: { drop, delay: 0, rewrite: 0, 'not-ready': 0, backpressure: 0 }
    };
}

/** A publisher whose stage handed `admitted` frames to a carrier and whose fault dropped `drop` sends. */
function toLossPublisher(agentId: string, admitted: number, drop: number): PublicationWorkloadPublisherResults {
    const counters = { ...PUBLICATION_STAGE.counters, staged: admitted, admitted };
    return {
        agentId,
        connect: CONNECT_RESULT,
        loop: { ...LOOP_RESULT, passed: 60, failed: 0 },
        stats: { rallar: { alm: { publication: { ...PUBLICATION_STAGE, counters } } } },
        lossRelease: toLossReleaseResult(drop),
        eventRows: undefined,
        clock: NO_CLOCK
    };
}

/** `count` samples, all above 10 and up to 20 ms. */
function toAgesUpTo20Ms(count: number): BoundedHistogram {
    return {
        upperBounds: AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS,
        bucketCounts: [0, 0, 0, 0, count, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        count,
        sum: 15 * count,
        min: 11,
        max: 20
    };
}

function toLossSubscriber(agentId: string, observed: number): PublicationWorkloadSubscriberResults {
    return toSubscriber(agentId, toReceivedResult(observed, { ...toAgesUpTo20Ms(observed) }, 0));
}

const LOSS_ROOM: PublicationWorkloadRoomResults = {
    group: GROUP,
    publishers: [toLossPublisher('agent-1', 60, 17)],
    subscribers: [toLossSubscriber('agent-2', 43), toLossSubscriber('agent-3', 43)],
    churners: [],
    excluded: []
};

const ROOM: PublicationWorkloadRoomResults = {
    group: GROUP,
    publishers: [PUBLISHER],
    subscribers: [
        toSubscriber('agent-2', toReceivedResult(60, FIRST_AGE_MS, 0)),
        toSubscriber('agent-3', toReceivedResult(58, SECOND_AGE_MS, 1))
    ],
    churners: [],
    excluded: []
};

const RUN: PublicationWorkloadRun = { parameters: POINT, rooms: [ROOM] };

/** The same three agents with two of them publishing, which leaves one subscriber. */
const TWO_PUBLISHER_POINT: PublicationWorkloadParameters = { ...POINT, publisherCount: 2 };

/** The same point in two rooms at once. */
const TWO_ROOM_POINT: PublicationWorkloadParameters = { ...POINT, groups: [GROUP, SECOND_GROUP] };

const SECOND_ROOM: PublicationWorkloadRoomResults = {
    group: SECOND_GROUP,
    publishers: [{ ...PUBLISHER, agentId: 'agent-4' }],
    subscribers: [
        toSubscriber('agent-5', toReceivedResult(13, AGES_UP_TO_10_MS, 1)),
        toSubscriber('agent-6', toReceivedResult(8, AGES_ABOVE_50_MS, 0))
    ],
    churners: [],
    excluded: []
};

/** A run of the point whose one room left these results. */
function toRunOfRoom(room: PublicationWorkloadRoomResults): PublicationWorkloadRun {
    return { parameters: POINT, rooms: [room] };
}

/** Frame k of the churning room's publisher, sent at the start of its loop's iteration k: 500 ms apart from T. */
const WINDOW_STARTED_AT_EPOCH_MS = 1_800_000_000_000;

const CHURN_LOOP = {
    ...LOOP_RESULT,
    passed: 60,
    failed: 0,
    results: Array.from({ length: 60 }, (_, index) => ({
        commandId: `publication-workload-publisher-frames:i${index + 1}:c1:publication-workload-publisher-send`,
        iteration: index + 1,
        result: {
            kind: 'messages.send',
            ok: true,
            startedAtEpochMs: WINDOW_STARTED_AT_EPOCH_MS + index * 500,
            endedAtEpochMs: WINDOW_STARTED_AT_EPOCH_MS + index * 500 + 1
        }
    }))
};

const CHURN_PUBLISHER: PublicationWorkloadPublisherResults = { ...PUBLISHER, loop: CHURN_LOOP };

const ONE_CHURNER = { kind: 'cycles', of: 'membership', churnersPerRoom: 1, cycleCount: 2, presentMs: 6_000, absentMs: 3_000 } as const;

/** The point's room of three: one publisher, one subscriber that stays and one that churns twice. */
const CHURN_POINT: PublicationWorkloadParameters = { ...POINT, churn: ONE_CHURNER };

/** The churner's close, connect and gate of cycle `index`, timed `[left, leftEnded, rejoinStarted, ready]` after T. */
function toCycleResults(index: number, offsetsMs: readonly [number, number, number, number]): PublicationWorkloadChurnerCycleResults {
    const [left, leftEnded, rejoinStarted, ready] = offsetsMs.map((offsetMs) => WINDOW_STARTED_AT_EPOCH_MS + offsetMs);
    const prefix = `publication-workload-subscriber-cycle-${index + 1}`;
    return {
        leave: {
            commandId: `${prefix}-leave`,
            kind: 'close',
            status: 'ok',
            ok: true,
            startedAtEpochMs: left,
            endedAtEpochMs: leftEnded,
            value: { closed: true }
        },
        rejoin: {
            commandId: `${prefix}-connect`,
            kind: 'rtc.connect',
            status: 'ok',
            ok: true,
            startedAtEpochMs: rejoinStarted,
            endedAtEpochMs: rejoinStarted + 800
        },
        ready: { commandId: `${prefix}-layout-accepted`, kind: 'loop', status: 'ok', ok: true, startedAtEpochMs: ready - 10, endedAtEpochMs: ready }
    };
}

/** Frames a churner's page logged, each 20 ms after its send: those it is owed, and frame 20, sent before a ready point. */
const CHURNER_FRAMES = [
    ...Array.from({ length: 12 }, (_, index) => index + 1),
    20,
    ...Array.from({ length: 12 }, (_, index) => index + 23),
    ...Array.from({ length: 16 }, (_, index) => index + 45)
];

/**
 * Left at 6,000 and 17,000 ms, rejoining at 9,000 and 20,000 and ready at 11,000 and 22,000: owed frames 1 to 12, sent
 * before 6,000, 23 to 34, sent from 11,000 until 17,000, and 45 to 60, sent from 22,000. Its count saw all 41 copies.
 */
const CHURNER: PublicationWorkloadChurnerResults = {
    agentId: 'agent-3',
    received: toReceivedResult(41, { ...toAgesUpTo20Ms(41) }, 0),
    arrivals: CHURNER_FRAMES.map((seq) => {
        const sentAtEpochMs = WINDOW_STARTED_AT_EPOCH_MS + (seq - 1) * 500;
        return toArrivalRow({ agentId: 'agent-3', senderId: PUBLISHER_SESSION, seq, sentAtEpochMs, atEpochMs: sentAtEpochMs + 20 });
    }),
    cycles: [toCycleResults(0, [6_000, 6_200, 9_000, 11_000]), toCycleResults(1, [17_000, 17_200, 20_000, 22_000])],
    clock: NO_CLOCK
};

const CHURN_ROOM: PublicationWorkloadRoomResults = {
    group: GROUP,
    publishers: [CHURN_PUBLISHER],
    subscribers: [toSubscriber('agent-2', toReceivedResult(60, FIRST_AGE_MS, 0))],
    churners: [CHURNER],
    excluded: []
};

function toChurnRun(room: PublicationWorkloadRoomResults): PublicationWorkloadRun {
    return { parameters: CHURN_POINT, rooms: [room] };
}

interface UnreadableRun {
    readonly unreadable: string;
    readonly run: PublicationWorkloadRun;
    readonly paths: readonly string[];
}

const UNREADABLE_RUNS: readonly UnreadableRun[] = [
    {
        unreadable: 'a loop result that is no object',
        run: toRunOfRoom({ ...ROOM, publishers: [{ ...PUBLISHER, loop: 'cancelled' }] }),
        paths: [
            '$.rooms[0].publishers[0].loop.passed',
            '$.rooms[0].publishers[0].loop.childResultCount',
            '$.rooms[0].publishers[0].loop.pacing.completedIterations',
            '$.rooms[0].publishers[0].loop.pacing.elapsedMs'
        ]
    },
    {
        unreadable: 'a loop that ran 61 children in its 60 iterations, so not one send per iteration',
        run: toRunOfRoom({ ...ROOM, publishers: [{ ...PUBLISHER, loop: { ...LOOP_RESULT, childResultCount: 61 } }] }),
        paths: ['$.rooms[0].publishers[0].loop.childResultCount']
    },
    {
        unreadable: 'a loop whose elapsed time is negative',
        run: toRunOfRoom({
            ...ROOM,
            publishers: [{ ...PUBLISHER, loop: { ...LOOP_RESULT, pacing: { ...LOOP_RESULT.pacing, elapsedMs: -1 } } }]
        }),
        paths: ['$.rooms[0].publishers[0].loop.pacing.elapsedMs']
    },
    {
        unreadable: 'a stats result that read no publication stage',
        run: toRunOfRoom({ ...ROOM, publishers: [{ ...PUBLISHER, stats: { status: 'ready', rallar: { connected: true } } }] }),
        paths: ['$.rooms[0].publishers[0].stats.rallar.alm.publication']
    },
    {
        unreadable: 'a publication stage with a negative holding',
        run: toRunOfRoom({
            ...ROOM,
            publishers: [{
                ...PUBLISHER,
                stats: { rallar: { alm: { publication: { ...PUBLICATION_STAGE, staged: -1 } } } }
            }]
        }),
        paths: ['$.rooms[0].publishers[0].stats.rallar.alm.publication.staged']
    },
    {
        unreadable: 'a subscriber whose count left no result value',
        run: toRunOfRoom({ ...ROOM, subscribers: [toSubscriber('agent-2', undefined), ROOM.subscribers[1]] }),
        paths: ['$.rooms[0].subscribers[0].received.observed', '$.rooms[0].subscribers[0].received.sampleAge']
    },
    {
        unreadable: 'a sample age whose unrecorded samples are no count',
        run: toRunOfRoom({
            ...ROOM,
            subscribers: [toSubscriber('agent-2', toReceivedResult(60, FIRST_AGE_MS, -1)), ROOM.subscribers[1]]
        }),
        paths: ['$.rooms[0].subscribers[0].received.sampleAge.unrecordedSamples']
    },
    {
        unreadable: 'a count that named no ageFrom',
        run: toRunOfRoom({
            ...ROOM,
            subscribers: [ROOM.subscribers[0], toSubscriber('agent-3', { observed: 58, received: [] })]
        }),
        paths: ['$.rooms[0].subscribers[1].received.sampleAge']
    },
    {
        unreadable: 'a sample age on other bounds, read from another payload field',
        run: toRunOfRoom({
            ...ROOM,
            subscribers: [
                toSubscriber('agent-2', {
                    observed: 1,
                    sampleAge: {
                        from: 'seq',
                        ageMs: { upperBounds: [10, 100], bucketCounts: [1, 0, 0], count: 1, sum: 4, min: 4, max: 4 },
                        unrecordedSamples: 0
                    }
                }),
                ROOM.subscribers[1]
            ]
        }),
        paths: [
            '$.rooms[0].subscribers[0].received.sampleAge.from',
            '$.rooms[0].subscribers[0].received.sampleAge.ageMs.upperBounds'
        ]
    },
    {
        unreadable: 'a count that differs from its recorded and unrecorded samples together',
        run: toRunOfRoom({
            ...ROOM,
            subscribers: [toSubscriber('agent-2', toReceivedResult(62, FIRST_AGE_MS, 1)), ROOM.subscribers[1]]
        }),
        paths: ['$.rooms[0].subscribers[0].received.observed']
    },
    {
        unreadable: 'a point that breaks a bound of the family',
        run: { ...RUN, parameters: { ...POINT, windowMs: 30_250 } },
        paths: ['$.parameters.windowMs']
    },
    {
        unreadable: 'several results at once',
        run: toRunOfRoom({
            ...ROOM,
            publishers: [{
                agentId: 'agent-1',
                connect: CONNECT_RESULT,
                loop: { ...LOOP_RESULT, passed: '59', pacing: { ...LOOP_RESULT.pacing, achievedRateHz: 'paced' } },
                stats: {},
                lossRelease: undefined,
                eventRows: undefined,
                clock: NO_CLOCK
            }],
            subscribers: [ROOM.subscribers[0], toSubscriber('agent-3', { observed: 58 })]
        }),
        paths: [
            '$.rooms[0].publishers[0].loop.passed',
            '$.rooms[0].publishers[0].loop.pacing.achievedRateHz',
            '$.rooms[0].publishers[0].stats.rallar.alm.publication',
            '$.rooms[0].subscribers[1].received.sampleAge'
        ]
    },
    {
        unreadable: 'a second publisher whose stats read no publication stage',
        run: {
            parameters: TWO_PUBLISHER_POINT,
            rooms: [{
                ...ROOM,
                publishers: [PUBLISHER, { ...PUBLISHER, agentId: 'agent-4', stats: {} }],
                subscribers: [ROOM.subscribers[0]]
            }]
        },
        paths: ['$.rooms[0].publishers[1].stats.rallar.alm.publication']
    },
    {
        unreadable: 'the results of two rooms for a point of one room, the second the first\'s again',
        run: { parameters: POINT, rooms: [ROOM, ROOM] },
        paths: [
            '$.rooms',
            '$.rooms[1].publishers[0].agentId',
            '$.rooms[1].subscribers[0].agentId',
            '$.rooms[1].subscribers[1].agentId'
        ]
    },
    {
        unreadable: 'the results of no room',
        run: { parameters: POINT, rooms: [] },
        paths: ['$.rooms']
    },
    {
        unreadable: 'one subscriber result for a point of two subscribers',
        run: toRunOfRoom({ ...ROOM, subscribers: [ROOM.subscribers[0]] }),
        paths: ['$.rooms[0].subscribers']
    },
    {
        unreadable: 'one subscriber result of two, and that one with no result value: the missing result, then the unread fields',
        run: toRunOfRoom({ ...ROOM, subscribers: [toSubscriber('agent-2', undefined)] }),
        paths: [
            '$.rooms[0].subscribers',
            '$.rooms[0].subscribers[0].received.observed',
            '$.rooms[0].subscribers[0].received.sampleAge'
        ]
    },
    {
        unreadable: 'three subscriber results for a point of two subscribers',
        run: toRunOfRoom({
            ...ROOM,
            subscribers: [...ROOM.subscribers, toSubscriber('agent-4', toReceivedResult(60, FIRST_AGE_MS, 0))]
        }),
        paths: ['$.rooms[0].subscribers']
    },
    {
        unreadable: 'no publisher result',
        run: toRunOfRoom({ ...ROOM, publishers: [] }),
        paths: ['$.rooms[0].publishers']
    },
    {
        unreadable: 'two publisher results for a point of one publisher',
        run: toRunOfRoom({ ...ROOM, publishers: [PUBLISHER, { ...PUBLISHER, agentId: 'agent-4' }] }),
        paths: ['$.rooms[0].publishers']
    },
    {
        unreadable: 'one subscriber\'s result given twice, which would count its messages twice',
        run: toRunOfRoom({ ...ROOM, subscribers: [ROOM.subscribers[0], ROOM.subscribers[0]] }),
        paths: ['$.rooms[0].subscribers[1].agentId']
    },
    {
        unreadable: 'one publisher\'s result given twice in a point of two publishers',
        run: {
            parameters: TWO_PUBLISHER_POINT,
            rooms: [{ ...ROOM, publishers: [PUBLISHER, PUBLISHER], subscribers: [ROOM.subscribers[0]] }]
        },
        paths: ['$.rooms[0].publishers[1].agentId']
    },
    {
        unreadable: 'an agent named as a subscriber of two rooms, which would count its messages twice for the point',
        run: {
            parameters: TWO_ROOM_POINT,
            rooms: [ROOM, { ...SECOND_ROOM, subscribers: [ROOM.subscribers[0], SECOND_ROOM.subscribers[1]] }]
        },
        paths: ['$.rooms[1].subscribers[0].agentId']
    },
    {
        unreadable: 'an agent named three times, as a publisher and a subscriber of one room and as a publisher of another',
        run: {
            parameters: TWO_ROOM_POINT,
            rooms: [
                { ...ROOM, subscribers: [{ ...ROOM.subscribers[0], agentId: 'agent-1' }, ROOM.subscribers[1]] },
                { ...SECOND_ROOM, publishers: [PUBLISHER] }
            ]
        },
        paths: ['$.rooms[0].subscribers[0].agentId', '$.rooms[1].publishers[0].agentId']
    },
    {
        unreadable: 'the results of one room for a point of two rooms',
        run: { parameters: TWO_ROOM_POINT, rooms: [ROOM] },
        paths: ['$.rooms']
    },
    {
        unreadable: 'a room whose results name a group the point does not have',
        run: toRunOfRoom({ ...ROOM, group: SECOND_GROUP }),
        paths: ['$.rooms[0].group']
    },
    {
        unreadable: 'the rooms of a two-room point in the other order than its groups',
        run: { parameters: TWO_ROOM_POINT, rooms: [SECOND_ROOM, ROOM] },
        paths: ['$.rooms[0].group', '$.rooms[1].group']
    },
    {
        unreadable: 'the second room of a two-room point under the first room\'s group',
        run: { parameters: TWO_ROOM_POINT, rooms: [ROOM, { ...SECOND_ROOM, group: GROUP }] },
        paths: ['$.rooms[1].group']
    },
    {
        unreadable: 'a publisher of a seeded point that left no value of its loss release',
        run: {
            parameters: WS_LOSS_POINT,
            rooms: [{ ...LOSS_ROOM, publishers: [{ ...LOSS_ROOM.publishers[0], lossRelease: undefined }] }]
        },
        paths: ['$.rooms[0].publishers[0].lossRelease']
    },
    {
        unreadable: 'a loss release whose dropped sends are no whole number',
        run: {
            parameters: WS_LOSS_POINT,
            rooms: [{ ...LOSS_ROOM, publishers: [{ ...LOSS_ROOM.publishers[0], lossRelease: toLossReleaseResult(1.5) }] }]
        },
        paths: ['$.rooms[0].publishers[0].lossRelease.acted']
    },
    {
        unreadable: 'a loss release for a point with no loss, whose recipes arm none',
        run: toRunOfRoom({ ...ROOM, publishers: [{ ...PUBLISHER, lossRelease: toLossReleaseResult(0) }] }),
        paths: ['$.rooms[0].publishers[0].lossRelease']
    },
    {
        unreadable: 'a publisher of a seeded point whose loop and loss release are both unreadable: the loop, then the release',
        run: {
            parameters: WS_LOSS_POINT,
            rooms: [{
                ...LOSS_ROOM,
                publishers: [{ ...LOSS_ROOM.publishers[0], loop: { ...LOOP_RESULT, passed: '60' }, lossRelease: 'released' }]
            }]
        },
        paths: ['$.rooms[0].publishers[0].loop.passed', '$.rooms[0].publishers[0].lossRelease.acted']
    },
    {
        // One agent leaves no subscriber, and the agents are the wrong value: a room has at least 2.
        unreadable: 'a point of one agent, which its two subscriber results are then not counted against',
        run: { ...RUN, parameters: { ...POINT, participantCount: 1 } },
        paths: ['$.parameters.participantCount']
    },
    {
        unreadable: 'a subscriber whose page logged fewer copies than its count saw',
        run: toRunOfRoom({
            ...ROOM,
            subscribers: [{ ...ROOM.subscribers[0], arrivals: ROOM.subscribers[0].arrivals.slice(0, 59) }, ROOM.subscribers[1]]
        }),
        paths: ['$.rooms[0].subscribers[0].arrivals']
    },
    {
        unreadable: 'a logged copy that names no sender',
        run: toRunOfRoom({
            ...ROOM,
            subscribers: [ROOM.subscribers[0], {
                ...ROOM.subscribers[1],
                arrivals: ROOM.subscribers[1].arrivals.map((row, index) =>
                    index === 3 ? toArrivalRow({ agentId: 'agent-3', senderId: ' ', seq: 4, sentAtEpochMs: 1, atEpochMs: 2 }) : row
                )
            }]
        }),
        paths: ['$.rooms[0].subscribers[1].arrivals[3].value.payload.senderId']
    },
    {
        unreadable: 'a churner result for a point with no churn',
        run: toRunOfRoom({ ...ROOM, churners: [{ ...CHURNER, agentId: 'agent-4' }] }),
        paths: ['$.rooms[0].churners']
    },
    {
        unreadable: 'no churner result for a point of one churner',
        run: toChurnRun({ ...CHURN_ROOM, churners: [] }),
        paths: ['$.rooms[0].churners']
    },
    {
        unreadable: 'a churner whose results time one of its two cycles',
        run: toChurnRun({ ...CHURN_ROOM, churners: [{ ...CHURNER, cycles: CHURNER.cycles.slice(0, 1) }] }),
        paths: ['$.rooms[0].churners[0].cycles']
    },
    {
        unreadable: 'a cycle whose leave and gate left no times',
        run: toChurnRun({
            ...CHURN_ROOM,
            churners: [{ ...CHURNER, cycles: [CHURNER.cycles[0], { ...CHURNER.cycles[1], leave: { ok: true }, ready: undefined }] }]
        }),
        paths: [
            '$.rooms[0].churners[0].cycles[1].leave.startedAtEpochMs',
            '$.rooms[0].churners[0].cycles[1].leave.endedAtEpochMs',
            '$.rooms[0].churners[0].cycles[1].ready.endedAtEpochMs'
        ]
    },
    {
        unreadable: 'a second cycle that leaves before the first turned ready',
        run: toChurnRun({
            ...CHURN_ROOM,
            churners: [{ ...CHURNER, cycles: [CHURNER.cycles[0], toCycleResults(1, [10_000, 17_200, 20_000, 22_000])] }]
        }),
        paths: ['$.rooms[0].churners[0].cycles[1]']
    },
    {
        unreadable: 'a cycle that turns ready before its rejoin started',
        run: toChurnRun({
            ...CHURN_ROOM,
            churners: [{ ...CHURNER, cycles: [toCycleResults(0, [6_000, 6_200, 9_000, 8_000]), CHURNER.cycles[1]] }]
        }),
        paths: ['$.rooms[0].churners[0].cycles[0]']
    },
    {
        unreadable: 'the publisher of a churning room whose connect names no session and one of whose sends has no start',
        run: toChurnRun({
            ...CHURN_ROOM,
            publishers: [{
                ...CHURN_PUBLISHER,
                connect: { status: 'connected' },
                loop: {
                    ...CHURN_LOOP,
                    results: CHURN_LOOP.results.map((child, index) => index === 4 ? { ...child, result: { ok: true } } : child)
                }
            }]
        }),
        paths: ['$.rooms[0].publishers[0].connect.sessionId', '$.rooms[0].publishers[0].loop.results[4].result.startedAtEpochMs']
    },
    {
        // 0 ms between frames is no point, and its frame count would be infinite: the churner is then owed nothing.
        unreadable: 'a churning point on ws under a seeded loss with no publish interval',
        run: {
            parameters: { ...WS_LOSS_POINT, churn: ONE_CHURNER, publishIntervalMs: 0 },
            rooms: [{
                ...CHURN_ROOM,
                publishers: [{ ...toLossPublisher('agent-1', 60, 18), loop: CHURN_LOOP }],
                subscribers: [toLossSubscriber('agent-2', 42)]
            }]
        },
        paths: ['$.parameters.publishIntervalMs']
    },
    {
        unreadable: 'an agent named both as the room\'s stable subscriber and as its churner',
        run: toChurnRun({ ...CHURN_ROOM, churners: [{ ...CHURNER, agentId: 'agent-2' }] }),
        paths: ['$.rooms[0].churners[0].agentId']
    }
];

describe('toPublicationWorkloadFigures', () => {
    it('repeats the point as configured, and reports as measured its room: the publisher\'s loop and stage, each subscriber\'s age ranges, and what was delivered', () => {
        // The 117 ages of both subscribers, counted up bucket by bucket: 4 up to 5 ms, 34 up to 10, 92 up to 20, 109 up to
        // 50, 115 up to 100, 116 up to 200 and 117 up to 500. Rank 59 lies in (10, 20], rank 112 in (50, 100] and rank
        // 116 in (100, 200]. 60 + 58 = 118 messages, one of them without an age. The point arms no loss, so no fault
        // counted a dropped send, and none is reported as 0.
        const published = { publisherCount: 1, admittedFrames: 59, droppedSends: null };
        const delivered = {
            subscriberCount: 2,
            observed: 118,
            unrecordedSamples: 1,
            sampleAgeMs: {
                kind: 'recorded',
                count: 117,
                min: 3,
                max: 420,
                p50: { atLeast: 10, atMost: 20 },
                p95: { atLeast: 50, atMost: 100 },
                p99: { atLeast: 100, atMost: 200 }
            }
        };

        expect(toPublicationWorkloadFigures(RUN).right).toEqual({
            configured: {
                parameters: POINT,
                // 1,000 / 500 = 2 Hz; one room of 3 agents; 3 - 1 = 2 subscribers; 57 of 60 is 0.95; 60 x 2 = 120 fan-out
                // messages.
                plan: {
                    offer: 'below-cadence',
                    frameCount: 60,
                    configuredRateHz: 2,
                    roomCount: 1,
                    agentCount: 3,
                    subscriberCount: 2,
                    stableSubscriberCount: 2,
                    churningSubscriberCount: 0,
                    unsubscribedHolderCount: 0,
                    nonHolderCount: 0,
                    expectedAdmissions: 60,
                    expectedLostFrames: 0,
                    expectedInboundMessages: 60,
                    minExpectedInboundMessages: 57,
                    minAcceptedSends: 57,
                    minStagedSends: 57,
                    maxInboundMessages: 60,
                    logicalFanoutMessages: 120
                }
            },
            measured: {
                rooms: [{
                    group: { applicationId: 'workload-app', workspaceId: 'workload-workspace', groupId: 'workload-room' },
                    publishers: [{
                        agentId: 'agent-1',
                        submittedSends: 59,
                        completedIterations: 60,
                        elapsedMs: 30_260,
                        achievedIterationRateHz: 1.9498,
                        publicationStage: PUBLICATION_STAGE,
                        droppedSends: null,
                        boundaries: null,
                        clock: null
                    }],
                    published,
                    churners: [],
                    excluded: [],
                    subscribers: [
                        {
                            agentId: 'agent-2',
                            observed: 60,
                            unrecordedSamples: 0,
                            clock: null,
                            sampleAgeClock: null,
                            duplicateArrivals: 0,
                            sampleAgeMs: {
                                kind: 'recorded',
                                count: 60,
                                min: 3,
                                max: 140,
                                p50: { atLeast: 10, atMost: 20 },
                                p95: { atLeast: 20, atMost: 50 },
                                p99: { atLeast: 100, atMost: 140 }
                            }
                        },
                        {
                            agentId: 'agent-3',
                            observed: 58,
                            unrecordedSamples: 1,
                            clock: null,
                            sampleAgeClock: null,
                            duplicateArrivals: 0,
                            sampleAgeMs: {
                                kind: 'recorded',
                                count: 57,
                                min: 6,
                                max: 420,
                                p50: { atLeast: 10, atMost: 20 },
                                p95: { atLeast: 50, atMost: 100 },
                                p99: { atLeast: 200, atMost: 420 }
                            }
                        }
                    ],
                    delivered
                }],
                published,
                delivered
            }
        });
    });

    it('states for a ws point under loss what was published beside what arrived: one publisher that admitted 60 and dropped 17, two subscribers that observed 43 each', () => {
        // The plan derives 18 lost frames from seed 7; the run's release read 17, and the record reports the 17.
        const figures = toPublicationWorkloadFigures({ parameters: WS_LOSS_POINT, rooms: [LOSS_ROOM] });

        const published = { publisherCount: 1, admittedFrames: 60, droppedSends: 17 };
        expect(figures.left).toBeUndefined();
        expect(figures.right?.configured.parameters.loss).toEqual({ kind: 'seeded', ratio: 0.25, seed: 7 });
        expect(figures.right?.configured.plan).toMatchObject({ expectedLostFrames: 18, expectedInboundMessages: 42 });
        expect(figures.right?.measured.rooms[0].publishers.map(({ agentId, droppedSends }) => ({ agentId, droppedSends })))
            .toEqual([{ agentId: 'agent-1', droppedSends: 17 }]);
        expect(figures.right?.measured.rooms[0].published).toEqual(published);
        expect(figures.right?.measured.published).toEqual(published);
        expect(figures.right?.measured.rooms[0].subscribers.map(({ observed }) => observed)).toEqual([43, 43]);
        expect(figures.right?.measured.delivered).toMatchObject({ subscriberCount: 2, observed: 86 });
    });

    it('adds the publishers of a room into its published figure, and every room\'s into the point\'s', () => {
        const point = { ...POINT, groups: [GROUP, SECOND_GROUP], publisherCount: 2, loss: QUARTER_LOSS };
        const figures = toPublicationWorkloadFigures({
            parameters: point,
            rooms: [
                {
                    group: GROUP,
                    publishers: [toLossPublisher('agent-1', 60, 37), toLossPublisher('agent-2', 59, 20)],
                    subscribers: [toLossSubscriber('agent-3', 120)],
                    churners: [],
                    excluded: []
                },
                {
                    group: SECOND_GROUP,
                    publishers: [toLossPublisher('agent-4', 58, 1), toLossPublisher('agent-5', 60, 0)],
                    subscribers: [toLossSubscriber('agent-6', 118)],
                    churners: [],
                    excluded: []
                }
            ]
        });

        // 60 + 59 = 119 admitted and 37 + 20 = 57 dropped; 58 + 60 = 118 and 1 + 0 = 1; 119 + 118 = 237 and 57 + 1 = 58.
        expect(figures.left).toBeUndefined();
        expect(figures.right?.measured.rooms.map((room) => room.published)).toEqual([
            { publisherCount: 2, admittedFrames: 119, droppedSends: 57 },
            { publisherCount: 2, admittedFrames: 118, droppedSends: 1 }
        ]);
        expect(figures.right?.measured.published).toEqual({ publisherCount: 4, admittedFrames: 237, droppedSends: 58 });
    });

    it('reports one delivered sample age for the room and for the point: both subscribers\' histograms merged, their messages and unrecorded samples added', () => {
        const figures = toPublicationWorkloadFigures(toRunOfRoom({
            ...ROOM,
            subscribers: [
                toSubscriber('agent-2', toReceivedResult(13, AGES_UP_TO_10_MS, 1)),
                toSubscriber('agent-3', toReceivedResult(8, AGES_ABOVE_50_MS, 0))
            ]
        }));

        // Twenty ages: 12 up to 10 ms, 7 up to 100 and 1 up to 500. Rank 10 lies in (5, 10], which the smallest sample
        // starts at 6, rank 19 in (50, 100] and rank 20 in (200, 500], which the largest sample ends at 420. 13 + 8 = 21
        // messages, one of them without an age.
        const delivered = {
            subscriberCount: 2,
            observed: 21,
            unrecordedSamples: 1,
            sampleAgeMs: {
                kind: 'recorded',
                count: 20,
                min: 6,
                max: 420,
                p50: { atLeast: 6, atMost: 10 },
                p95: { atLeast: 50, atMost: 100 },
                p99: { atLeast: 200, atMost: 420 }
            }
        };
        expect(figures.left).toBeUndefined();
        expect(figures.right?.measured.rooms[0].delivered).toEqual(delivered);
        expect(figures.right?.measured.delivered).toEqual(delivered);
    });

    it.each(UNREADABLE_RUNS)('names every field it cannot read of $unreadable', ({ run, paths }) => {
        const figures = toPublicationWorkloadFigures(run);

        expect(figures.right).toBeUndefined();
        expect(figures.left?.map((issue) => issue.slice(0, issue.indexOf(' ')))).toEqual(paths);
    });

    it('reads the results of both publishers of a two-publisher point, in the order the run gives them', () => {
        const figures = toPublicationWorkloadFigures({
            parameters: TWO_PUBLISHER_POINT,
            rooms: [{
                ...ROOM,
                publishers: [PUBLISHER, { ...PUBLISHER, agentId: 'agent-4', loop: { ...LOOP_RESULT, passed: 60, failed: 0 } }],
                subscribers: [ROOM.subscribers[0]]
            }]
        });

        expect(figures.left).toBeUndefined();
        // 3 - 2 = 1 subscriber, which hears both publishers: 60 x 2 = 120 messages, 114 of them at 0.95.
        expect(figures.right?.configured.plan)
            .toMatchObject({ subscriberCount: 1, expectedInboundMessages: 120, minExpectedInboundMessages: 114 });
        expect(figures.right?.measured.rooms[0].publishers.map(({ agentId, submittedSends }) => ({ agentId, submittedSends })))
            .toEqual([{ agentId: 'agent-1', submittedSends: 59 }, { agentId: 'agent-4', submittedSends: 60 }]);
        expect(figures.right?.measured.rooms[0].delivered.subscriberCount).toBe(1);
    });

    it('reads a loop of one iteration, which has no interval and so states no rate, as a rate of null', () => {
        const figures = toPublicationWorkloadFigures(toRunOfRoom({
            ...ROOM,
            publishers: [{
                ...PUBLISHER,
                loop: {
                    ...LOOP_RESULT,
                    iterations: 1,
                    childResultCount: 1,
                    passed: 1,
                    failed: 0,
                    pacing: { requestedIntervalMs: 500, requestedRateHz: 2, plannedIterations: 60, completedIterations: 1, elapsedMs: 12 }
                }
            }]
        }));

        expect(figures.left).toBeUndefined();
        expect(figures.right?.measured.rooms[0].publishers).toEqual([{
            agentId: 'agent-1',
            submittedSends: 1,
            completedIterations: 1,
            elapsedMs: 12,
            achievedIterationRateHz: null,
            publicationStage: PUBLICATION_STAGE,
            droppedSends: null,
            boundaries: null,
            clock: null
        }]);
    });

    it('reports each room of a two-room point under the group its results name, and one delivered sample age over the subscribers of both rooms', () => {
        const figures = toPublicationWorkloadFigures({ parameters: TWO_ROOM_POINT, rooms: [ROOM, SECOND_ROOM] });

        expect(figures.left).toBeUndefined();
        expect(figures.right?.configured.plan).toMatchObject({ roomCount: 2, agentCount: 6, logicalFanoutMessages: 240 });
        expect(
            figures.right?.measured.rooms.map(({ group, publishers, delivered }) => ({
                group,
                publisherAgentIds: publishers.map((publisher) => publisher.agentId),
                delivered: { subscriberCount: delivered.subscriberCount, observed: delivered.observed }
            }))
        ).toEqual([
            { group: GROUP, publisherAgentIds: ['agent-1'], delivered: { subscriberCount: 2, observed: 118 } },
            { group: SECOND_GROUP, publisherAgentIds: ['agent-4'], delivered: { subscriberCount: 2, observed: 21 } }
        ]);
        // The 117 ages of the first room and the 20 of the second, counted up bucket by bucket: 4 up to 5 ms, 46 up to
        // 10, 104 up to 20, 121 up to 50, 134 up to 100, 135 up to 200 and 137 up to 500. Rank 69 lies in (10, 20], rank
        // 131 in (50, 100] and rank 136 in (200, 500], which the largest sample ends at 420. 118 + 21 = 139 messages,
        // two of them without an age.
        expect(figures.right?.measured.delivered).toEqual({
            subscriberCount: 4,
            observed: 139,
            unrecordedSamples: 2,
            sampleAgeMs: {
                kind: 'recorded',
                count: 137,
                min: 3,
                max: 420,
                p50: { atLeast: 10, atMost: 20 },
                p95: { atLeast: 50, atMost: 100 },
                p99: { atLeast: 200, atMost: 420 }
            }
        });
    });

    it('says that subscribers recorded no age, each and together, and reports no zero in its place', () => {
        const figures = toPublicationWorkloadFigures(toRunOfRoom({
            ...ROOM,
            subscribers: [
                toSubscriber('agent-2', toReceivedResult(3, NO_AGE_MS, 3)),
                toSubscriber('agent-3', toReceivedResult(2, NO_AGE_MS, 2))
            ]
        }));

        // 3 + 2 = 5 messages, none of them with an age.
        const delivered = { subscriberCount: 2, observed: 5, unrecordedSamples: 5, sampleAgeMs: { kind: 'no-samples' } };
        expect(figures.right?.measured.rooms[0].subscribers).toEqual([
            {
                agentId: 'agent-2',
                observed: 3,
                unrecordedSamples: 3,
                sampleAgeMs: { kind: 'no-samples' },
                clock: null,
                sampleAgeClock: null,
                duplicateArrivals: 0
            },
            {
                agentId: 'agent-3',
                observed: 2,
                unrecordedSamples: 2,
                sampleAgeMs: { kind: 'no-samples' },
                clock: null,
                sampleAgeClock: null,
                duplicateArrivals: 0
            }
        ]);
        expect(figures.right?.measured.rooms[0].delivered).toEqual(delivered);
        expect(figures.right?.measured.delivered).toEqual(delivered);
    });

    it('reports a subscriber that observed more copies than the publisher had frames as it observed them', () => {
        // One copy more than the 60 frames, in the bucket up to 20 ms: 4 + 20 + 29 + 5 + 2 + 1 = 61.
        const ageMs = {
            ...FIRST_AGE_MS,
            bucketCounts: [0, 0, 4, 20, 29, 5, 2, 1, 0, 0, 0, 0, 0, 0, 0, 0],
            count: 61,
            sum: 885
        } satisfies BoundedHistogram;

        const figures = toPublicationWorkloadFigures(toRunOfRoom({
            ...ROOM,
            subscribers: [toSubscriber('agent-2', toReceivedResult(61, ageMs, 0)), ROOM.subscribers[1]]
        }));

        expect(figures.right?.configured.plan.expectedInboundMessages).toBe(60);
        expect(figures.right?.measured.rooms[0].subscribers[0])
            .toMatchObject({ observed: 61, sampleAgeMs: { count: 61 } });
    });
});

describe('toPublicationWorkloadFigures for a point whose subscribers churn', () => {
    it('reports the churner apart from the stable subscriber: what it was owed and got, and what each cycle cost', () => {
        const figures = toPublicationWorkloadFigures(toChurnRun(CHURN_ROOM));

        expect(figures.left).toBeUndefined();
        expect(figures.right?.configured.plan).toMatchObject({ subscriberCount: 2, stableSubscriberCount: 1, churningSubscriberCount: 1 });
        // 12 + 12 + 16 = 40 owed frames, all logged; frame 20 was logged at 9,520, after the rejoin at 9,000. The first cycle's
        // rejoin window [9,000, 11,000) holds frames 19 to 22, of which 20 arrived; the second's [20,000, 22,000) holds
        // frames 41 to 44, none of which arrived, and its first frame after the rejoin is 45, logged at 22,020.
        expect(figures.right?.measured.rooms[0].churners).toEqual([{
            agentId: 'agent-3',
            observed: 41,
            unrecordedSamples: 0,
            clock: null,
            sampleAgeClock: null,
            duplicateArrivals: 0,
            sampleAgeMs: {
                kind: 'recorded',
                count: 41,
                min: 11,
                max: 20,
                p50: { atLeast: 11, atMost: 20 },
                p95: { atLeast: 11, atMost: 20 },
                p99: { atLeast: 11, atMost: 20 }
            },
            churn: {
                owedFrames: 40,
                owedDelivered: 40,
                // Frame 20 was logged after the first rejoin started: before the ready point, not while away.
                copiesWhileAway: 0,
                cycles: [
                    {
                        leftAtEpochMs: WINDOW_STARTED_AT_EPOCH_MS + 6_000,
                        rejoinStartedAtEpochMs: WINDOW_STARTED_AT_EPOCH_MS + 9_000,
                        readyAtEpochMs: WINDOW_STARTED_AT_EPOCH_MS + 11_000,
                        rejoinToReadyMs: 2_000,
                        rejoinToFirstFrameMs: 520,
                        deliveredBeforeReady: 1,
                        missedBeforeReady: 3,
                        // Frames 23 to 34, sent from the ready point at 11,000 until the leave at 17,000.
                        owedAfterReady: 12
                    },
                    {
                        leftAtEpochMs: WINDOW_STARTED_AT_EPOCH_MS + 17_000,
                        rejoinStartedAtEpochMs: WINDOW_STARTED_AT_EPOCH_MS + 20_000,
                        readyAtEpochMs: WINDOW_STARTED_AT_EPOCH_MS + 22_000,
                        rejoinToReadyMs: 2_000,
                        rejoinToFirstFrameMs: 2_020,
                        deliveredBeforeReady: 0,
                        missedBeforeReady: 4,
                        // Frames 45 to 60, sent after the last ready point.
                        owedAfterReady: 16
                    }
                ],
                // Every owed copy was logged 20 ms after its send.
                owedSampleAgeMs: {
                    kind: 'recorded',
                    count: 40,
                    min: 20,
                    max: 20,
                    p50: { atLeast: 20, atMost: 20 },
                    p95: { atLeast: 20, atMost: 20 },
                    p99: { atLeast: 20, atMost: 20 }
                },
                owedUnrecordedSamples: 0
            }
        }]);
        // The delivered figures are the stable subscriber's alone: a churner's copies are of another window.
        expect(figures.right?.measured.rooms[0].subscribers.map(({ agentId }) => agentId)).toEqual(['agent-2']);
        expect(figures.right?.measured.delivered).toMatchObject({ subscriberCount: 1, observed: 60 });
    });

    it('counts a copy a stable subscriber\'s page logged twice as a duplicate, which its count did not see', () => {
        const [stable] = CHURN_ROOM.subscribers;
        const figures = toPublicationWorkloadFigures(toChurnRun({
            ...CHURN_ROOM,
            subscribers: [{ ...stable, arrivals: [...stable.arrivals, stable.arrivals[6]] }]
        }));

        expect(figures.right?.measured.rooms[0].subscribers[0]).toMatchObject({ observed: 60, duplicateArrivals: 1 });
    });

    it('owes a churner on ws none of the frames the seed drops: 28 of the 40 it would be owed without loss', () => {
        // Seed 7 drops 1, 2, 8 and 12 of frames 1 to 12, 23, 24, 25 and 29 of 23 to 34, and 53, 54, 57 and 60 of 45 to
        // 60: 8 + 8 + 12 = 28 owed. Of the rejoin windows' frames it drops 21, and 42 and 43.
        const figures = toPublicationWorkloadFigures({
            parameters: { ...WS_LOSS_POINT, churn: ONE_CHURNER },
            rooms: [{
                ...CHURN_ROOM,
                publishers: [{ ...toLossPublisher('agent-1', 60, 18), loop: CHURN_LOOP }],
                subscribers: [toLossSubscriber('agent-2', 42)]
            }]
        });

        expect(figures.left).toBeUndefined();
        expect(figures.right?.measured.rooms[0].churners[0].churn).toMatchObject({ owedFrames: 28, owedDelivered: 28 });
        expect(
            figures.right?.measured.rooms[0].churners[0].churn.cycles.map(({ deliveredBeforeReady, missedBeforeReady }) => ({
                deliveredBeforeReady,
                missedBeforeReady
            }))
        ).toEqual([{ deliveredBeforeReady: 1, missedBeforeReady: 2 }, { deliveredBeforeReady: 0, missedBeforeReady: 2 }]);
        // 12 - 4 after the first ready point, 16 - 4 after the second.
        expect(figures.right?.measured.rooms[0].churners[0].churn.cycles.map((cycle) => cycle.owedAfterReady)).toEqual([8, 12]);
    });

    it('owes a churner of two publishers each one\'s frames, by the session that sent them', () => {
        const secondSession = 'session-second-publisher';
        const secondPublisher = { ...CHURN_PUBLISHER, agentId: 'agent-4', connect: { sessionId: secondSession } };
        const figures = toPublicationWorkloadFigures({
            parameters: { ...CHURN_POINT, participantCount: 4, publisherCount: 2 },
            rooms: [{ ...CHURN_ROOM, publishers: [CHURN_PUBLISHER, secondPublisher] }]
        });

        // The second publisher's 40 owed frames never arrived: the churner's log holds the first publisher's alone.
        expect(figures.left).toBeUndefined();
        expect(figures.right?.measured.rooms[0].churners[0].churn).toMatchObject({ owedFrames: 80, owedDelivered: 40 });
    });

    it('times each frame by its loop child\'s start, not by its payload\'s stamp', () => {
        // Frame 19's child started at the first rejoin, 9,000, and its payload carries a stamp a millisecond earlier; the
        // copy was logged 50 ms after the child's start.
        const stampedEarly = toArrivalRow({
            agentId: 'agent-3',
            senderId: PUBLISHER_SESSION,
            seq: 19,
            sentAtEpochMs: WINDOW_STARTED_AT_EPOCH_MS + 8_999,
            atEpochMs: WINDOW_STARTED_AT_EPOCH_MS + 9_050
        });
        const loop = {
            ...CHURN_LOOP,
            results: CHURN_LOOP.results.map((child) =>
                child.iteration === 19
                    ? { ...child, result: { ...child.result, startedAtEpochMs: WINDOW_STARTED_AT_EPOCH_MS + 9_000 } }
                    : child
            )
        };
        const figures = toPublicationWorkloadFigures(toChurnRun({
            ...CHURN_ROOM,
            publishers: [{ ...CHURN_PUBLISHER, loop }],
            churners: [{ ...CHURNER, received: toReceivedResult(42, { ...toAgesUpTo20Ms(42) }, 0), arrivals: [...CHURNER.arrivals, stampedEarly] }]
        }));

        expect(figures.left).toBeUndefined();
        expect(figures.right?.measured.rooms[0].churners[0].churn.cycles[0]).toMatchObject({
            rejoinToFirstFrameMs: 50,
            deliveredBeforeReady: 2
        });
    });
});

describe('toPublicationWorkloadFigures for a point on the granted topic', () => {
    /** A room of five: the point's publisher and two subscribers, and an unsubscribed holder and a non-holder. */
    const GRANTED_POINT: PublicationWorkloadParameters = {
        ...POINT,
        participantCount: 5,
        topic: { kind: 'granted', unsubscribedHolderCount: 1, nonHolderCount: 1 }
    };

    /** The recorder's row of one ALM inbound diagnostic of `agentId`'s page about frame `msgId`. */
    function toDiagnosticRow(agentId: string, data: ApiJsonObject): ApiJsonValue {
        return {
            agentId,
            atEpochMs: WINDOW_STARTED_AT_EPOCH_MS,
            value: {
                kind: 'diagnostic',
                topic: 'rallar.browser.alm.inbound_diagnostics',
                payload: { data: { typeId: 'room.publication-workload.frame.v1', ...data } }
            }
        };
    }

    /** The holder's page admitted all 60 frames and forwarded them; the non-holder's admitted none. */
    const EVENT_ROWS = Array.from({ length: 60 }, (_, index) => [
        toDiagnosticRow('agent-4', { kind: 'admission-outcome', msgId: `m-${index}`, outcome: 'committed' }),
        toDiagnosticRow('agent-4', { kind: 'dispatch-decision', msgId: `m-${index}`, disposition: 'local-disabled' })
    ]).flat();

    const GRANTED_ROOM: PublicationWorkloadRoomResults = {
        ...ROOM,
        excluded: [
            { agentId: 'agent-4', role: 'unsubscribed-holder', eventRows: EVENT_ROWS },
            { agentId: 'agent-5', role: 'non-holder', eventRows: EVENT_ROWS }
        ]
    };

    it('reports each excluded member apart from the subscribers: what its page admitted and did not deliver, and no copy', () => {
        const figures = toPublicationWorkloadFigures({ parameters: GRANTED_POINT, rooms: [GRANTED_ROOM] });

        expect(figures.left).toBeUndefined();
        expect(figures.right?.measured.rooms[0].excluded).toEqual([
            {
                agentId: 'agent-4',
                role: 'unsubscribed-holder',
                recordedCopies: 0,
                receivedFrames: 60,
                deliveredFrames: 0,
                undeliveredFrames: 60
            },
            {
                agentId: 'agent-5',
                role: 'non-holder',
                recordedCopies: 0,
                receivedFrames: 0,
                deliveredFrames: 0,
                undeliveredFrames: 0
            }
        ]);
        expect(figures.right?.measured.rooms[0].subscribers.map(({ agentId }) => agentId)).toEqual(['agent-2', 'agent-3']);
    });

    it('holds a run to one excluded result per agent of each kind the point excludes, and to agents no other result names', () => {
        const twoHolders = toPublicationWorkloadFigures({
            parameters: GRANTED_POINT,
            rooms: [{ ...GRANTED_ROOM, excluded: [GRANTED_ROOM.excluded[0], { ...GRANTED_ROOM.excluded[0], agentId: 'agent-6' }] }]
        });
        const twice = toPublicationWorkloadFigures({
            parameters: GRANTED_POINT,
            rooms: [{ ...GRANTED_ROOM, excluded: [GRANTED_ROOM.excluded[0], { ...GRANTED_ROOM.excluded[1], agentId: 'agent-2' }] }]
        });

        expect(twoHolders.left).toEqual([
            '$.rooms[0].excluded must hold 1 unsubscribed-holder results, one per agent of the role; it holds 2',
            '$.rooms[0].excluded must hold 1 non-holder results, one per agent of the role; it holds 0'
        ]);
        expect(twice.left).toEqual([
            '$.rooms[0].excluded[1].agentId must name another agent than $.rooms[0].subscribers[0].agentId, agent-2'
        ]);
    });

    it('holds a point on the room topic to no excluded result', () => {
        expect(toPublicationWorkloadFigures({ parameters: POINT, rooms: [GRANTED_ROOM] }).left).toEqual([
            '$.rooms[0].excluded must hold 0 unsubscribed-holder results, one per agent of the role; it holds 1',
            '$.rooms[0].excluded must hold 0 non-holder results, one per agent of the role; it holds 1'
        ]);
    });
});

describe('toPublicationWorkloadFigures for a point on the API\'s clock', () => {
    const API_TIME_POINT: PublicationWorkloadParameters = { ...POINT, clock: { kind: 'api-time' } };
    const PUBLISHER_BEFORE = { offsetMs: -5_000, uncertaintyMs: 10, measuredAtEpochMs: 1_800_000_005_000 };
    const PUBLISHER_AFTER = { offsetMs: -4_990, uncertaintyMs: 12, measuredAtEpochMs: 1_800_000_305_000 };
    const SUBSCRIBER_BEFORE = { offsetMs: 40, uncertaintyMs: 8, measuredAtEpochMs: 1_799_999_999_960 };
    const SAMPLE_AGE_CLOCK = { toleranceMs: 260, zeroedSamples: 3, lowestAgeMs: -17 };

    /** The value of the loop a role runs its second reading in. */
    function toAfterResult(result: ApiJsonObject): ApiJsonObject {
        return { iterations: 1, childResultCount: 1, results: [{ iteration: 1, result }] };
    }

    const PUBLISHER_CLOCK = {
        before: { reference: 'api-time', ...PUBLISHER_BEFORE },
        after: toAfterResult({ ok: true, value: { reference: 'api-time', ...PUBLISHER_AFTER } })
    };
    const SUBSCRIBER_CLOCK = {
        before: { reference: 'api-time', ...SUBSCRIBER_BEFORE },
        after: toAfterResult({ ok: false, error: { code: 'RALLAR_BLACK_BOX_CLOCK_OFFSET_NOT_MEASURED', message: 'none' } })
    };

    function toReceivedWithClock(clock: ApiJsonValue | undefined): ApiJsonObject {
        const received = toReceivedResult(60, FIRST_AGE_MS, 0);
        const sampleAge = isApiJsonObject(received.sampleAge) ? received.sampleAge : {};
        return { ...received, sampleAge: clock === undefined ? sampleAge : { ...sampleAge, clock } };
    }

    const SUBSCRIBERS = ['agent-2', 'agent-3'].map((agentId) => ({
        ...toSubscriber(agentId, toReceivedWithClock(SAMPLE_AGE_CLOCK)),
        clock: SUBSCRIBER_CLOCK
    }));
    const CLOCK_ROOM: PublicationWorkloadRoomResults = { ...ROOM, publishers: [{ ...PUBLISHER, clock: PUBLISHER_CLOCK }], subscribers: SUBSCRIBERS };

    function toIssuePaths(room: PublicationWorkloadRoomResults, parameters: PublicationWorkloadParameters): readonly string[] {
        return (toPublicationWorkloadFigures({ parameters, rooms: [room] }).left ?? []).map((issue) => issue.split(' ')[0]);
    }

    it('states each agent\'s readings before and after the window beside what the tolerance did to the ages', () => {
        const figures = toPublicationWorkloadFigures({ parameters: API_TIME_POINT, rooms: [CLOCK_ROOM] });

        expect(figures.left).toBeUndefined();
        const [room] = figures.right!.measured.rooms;
        expect(room.publishers[0].clock).toEqual({ before: PUBLISHER_BEFORE, after: PUBLISHER_AFTER });
        for (const subscriber of room.subscribers) {
            // The second reading failed, which the run reports and no figure hides.
            expect(subscriber.clock).toEqual({ before: SUBSCRIBER_BEFORE, after: null });
            expect(subscriber.sampleAgeClock).toEqual(SAMPLE_AGE_CLOCK);
        }
    });

    it('states no lowest age where no copy held a stamp', () => {
        const room = {
            ...CLOCK_ROOM,
            subscribers: [{ ...SUBSCRIBERS[0], received: toReceivedWithClock({ ...SAMPLE_AGE_CLOCK, lowestAgeMs: null }) }, SUBSCRIBERS[1]]
        };

        const figures = toPublicationWorkloadFigures({ parameters: API_TIME_POINT, rooms: [room] });

        expect(figures.right?.measured.rooms[0].subscribers[0].sampleAgeClock).toEqual({ ...SAMPLE_AGE_CLOCK, lowestAgeMs: null });
    });

    it.each([
        ['is no object', 'api-time'],
        ['lacks its tolerance', { zeroedSamples: 0, lowestAgeMs: 4 }],
        ['counts a negative number of zeroed ages', { ...SAMPLE_AGE_CLOCK, zeroedSamples: -1 }],
        ['states its lowest age as text', { ...SAMPLE_AGE_CLOCK, lowestAgeMs: '4' }],
        ['is absent', undefined]
    ])('refuses a sample age whose clock %s', (_label, clock) => {
        const room = { ...CLOCK_ROOM, subscribers: [SUBSCRIBERS[0], { ...SUBSCRIBERS[1], received: toReceivedWithClock(clock) }] };

        expect(toIssuePaths(room, API_TIME_POINT)).toEqual(['$.rooms[0].subscribers[1].received.sampleAge.clock']);
    });

    it.each([
        ['no first reading', { ...PUBLISHER_CLOCK, before: undefined }, 'before'],
        ['a first reading to another clock', { ...PUBLISHER_CLOCK, before: { ...PUBLISHER_BEFORE, reference: 'peer' } }, 'before'],
        ['a first reading with no uncertainty', { ...PUBLISHER_CLOCK, before: { ...PUBLISHER_CLOCK.before, uncertaintyMs: null } }, 'before'],
        ['no second attempt', { ...PUBLISHER_CLOCK, after: undefined }, 'after'],
        ['a second reading that passed and states none', { ...PUBLISHER_CLOCK, after: toAfterResult({ ok: true, value: {} }) }, 'after']
    ])('refuses a publisher with %s', (_label, clock, field) => {
        const room = { ...CLOCK_ROOM, publishers: [{ ...PUBLISHER, clock }] };

        expect(toIssuePaths(room, API_TIME_POINT)).toEqual([`$.rooms[0].publishers[0].clock.${field}`]);
    });

    it('refuses the readings of the API\'s clock in a point on its agents\' own', () => {
        expect(toIssuePaths(CLOCK_ROOM, POINT)).toEqual([
            '$.rooms[0].publishers[0].clock',
            '$.rooms[0].subscribers[0].received.sampleAge.clock',
            '$.rooms[0].subscribers[0].clock',
            '$.rooms[0].subscribers[1].received.sampleAge.clock',
            '$.rooms[0].subscribers[1].clock'
        ]);
    });
});
