/** Where a figure of the profile comes from; every record of a run repeats it. */
export type AlmSevereFigureOrigin = 'published' | 'third-party-copy' | 'chosen' | 'computed';

export interface AlmSevereFigure<T> {
    readonly value: T;
    readonly origin: AlmSevereFigureOrigin;
    /** What was published, copied or computed from, or who chose the figure and why. */
    readonly source: string;
}

/** The delay of one direction, in milliseconds; each packet or byte chunk gets a delay from this range. */
export interface AlmSevereDelayRange {
    readonly shortest: number;
    readonly longest: number;
}

/**
 * Periods in which the network passes nothing. Lengths and spacings are drawn uniformly from their ranges; a spacing
 * runs from the start of one stall to the start of the next, and the shortest is longer than the longest stall.
 */
export interface AlmSevereStallRanges {
    readonly shortestMs: number;
    readonly longestMs: number;
    readonly shortestSpacingMs: number;
    readonly longestSpacingMs: number;
}

/** The longest round trip within which a page still connects. */
export interface AlmSevereEntryLimit {
    readonly maxRoundTripMs: number;
}

export const ALM_SEVERE_CONDITION_NAMES = ['good', 'mobile-like', 'poor', 'narrow', 'past-the-limit'] as const;

export type AlmSevereConditionName = typeof ALM_SEVERE_CONDITION_NAMES[number];

/** What one condition of the severe-environment profile does to the network during the bad phase. */
export interface AlmSevereCondition {
    readonly name: AlmSevereConditionName;
    readonly badPhaseMs: AlmSevereFigure<number>;
    readonly delayMs: AlmSevereFigure<AlmSevereDelayRange>;
    readonly stalls: AlmSevereFigure<AlmSevereStallRanges | 'none'>;
    /** The share of packets lost at the datagram relay; the stream relay carries TCP, which cannot lose one. */
    readonly lossRatio: AlmSevereFigure<number>;
    /** For each link, which is one direction of one connection. */
    readonly bytesPerSecond: AlmSevereFigure<number | 'uncapped'>;
    /** The backlog the datagram relay holds before it drops a packet; the stream relay holds back its sender. */
    readonly queueLimitMs: AlmSevereFigure<number | 'unbounded'>;
    /** Of each message, without its envelope. */
    readonly payloadBytes: AlmSevereFigure<number>;
}

/** How far past the entry limit each round trip of the condition past it is. */
const PAST_THE_LIMIT_FACTOR = 1.5;
const NOT_VARIED = 'this condition does not vary it';
const DEFAULT_BAD_PHASE_MS = toChosen(60_000, 'the profile\'s design');
const NO_STALLS = toChosen<'none'>('none', NOT_VARIED);
const NO_LOSS = toChosen(0, NOT_VARIED);
const UNCAPPED = toChosen<'uncapped'>('uncapped', NOT_VARIED);
const DEFAULT_PAYLOAD_BYTES = toChosen(256, 'the profile\'s design: a small state of a game');
const UNBOUNDED_QUEUE = toChosen<'unbounded'>('unbounded', 'without a bandwidth cap no backlog forms');

const GOOD: AlmSevereCondition = {
    name: 'good',
    badPhaseMs: toChosen(60_000, 'the profile\'s design: the phases of the other conditions, so that figures compare'),
    delayMs: toChosen({ shortest: 0, longest: 0 }, 'the plan\'s nominal profile'),
    stalls: toChosen('none', 'the plan\'s nominal profile'),
    lossRatio: toChosen(0, 'the plan\'s nominal profile'),
    bytesPerSecond: toChosen('uncapped', 'the plan\'s nominal profile'),
    queueLimitMs: UNBOUNDED_QUEUE,
    payloadBytes: DEFAULT_PAYLOAD_BYTES
};

const MOBILE_LIKE: AlmSevereCondition = {
    name: 'mobile-like',
    badPhaseMs: toChosen(150_000, 'the profile\'s design: longer, because its stalls are rarer'),
    delayMs: toChosen({ shortest: 40, longest: 150 }, '#1268'),
    stalls: toChosen(
        { shortestMs: 500, longestMs: 2000, shortestSpacingMs: 15_000, longestSpacingMs: 45_000 },
        '#1268 for the lengths and "about every 30 s"; the profile reads "about" as 0.5 to 1.5 times'
    ),
    lossRatio: toChosen(0.02, '#1268'),
    bytesPerSecond: UNCAPPED,
    queueLimitMs: UNBOUNDED_QUEUE,
    payloadBytes: DEFAULT_PAYLOAD_BYTES
};

const POOR: AlmSevereCondition = {
    name: 'poor',
    badPhaseMs: DEFAULT_BAD_PHASE_MS,
    delayMs: toChosen({ shortest: 100, longest: 400 }, '#1268'),
    stalls: toChosen(
        { shortestMs: 1000, longestMs: 5000, shortestSpacingMs: 7500, longestSpacingMs: 22_500 },
        '#1268 for the lengths and "about every 15 s"; the profile reads "about" as 0.5 to 1.5 times'
    ),
    lossRatio: toChosen(0.05, '#1268'),
    bytesPerSecond: UNCAPPED,
    queueLimitMs: UNBOUNDED_QUEUE,
    payloadBytes: DEFAULT_PAYLOAD_BYTES
};

const NARROW: AlmSevereCondition = {
    name: 'narrow',
    badPhaseMs: DEFAULT_BAD_PHASE_MS,
    delayMs: {
        value: { shortest: 50, longest: 50 },
        origin: 'published',
        source: 'RFC 8868, from a search extract'
    },
    stalls: NO_STALLS,
    lossRatio: NO_LOSS,
    bytesPerSecond: {
        value: 30_000,
        origin: 'third-party-copy',
        source: '240 kbit/s, a third-party copy of Apple\'s EDGE preset'
    },
    queueLimitMs: toChosen(1000, 'the 1 s lifetime of a `live` message: one that waited longer arrives expired'),
    payloadBytes: toChosen(
        3900,
        'sized on the wire without the cap: a publisher\'s connection is offered 1.02 to 1.05 times the cap on ws and ' +
            'each of its links 1.15 to 1.22 times on rtc; the page that only receives gets twice the cap on ws'
    )
};

/** The five conditions of the profile, in the order it runs them; only the last depends on the entry limit. */
export function createAlmSevereConditions(entryLimit: AlmSevereEntryLimit): readonly AlmSevereCondition[] {
    const oneWayMs = entryLimit.maxRoundTripMs * PAST_THE_LIMIT_FACTOR / 2;
    return [GOOD, MOBILE_LIKE, POOR, NARROW, {
        name: 'past-the-limit',
        badPhaseMs: toChosen(
            150_000,
            'the way back of a page ends about 122 s after the network turned bad, as measured over ws and rtc; the ' +
                'rest is margin'
        ),
        delayMs: {
            value: { shortest: oneWayMs, longest: oneWayMs },
            origin: 'computed',
            source: `half of ${PAST_THE_LIMIT_FACTOR} times the entry limit of ${entryLimit.maxRoundTripMs} ms; ` +
                'the factor is chosen'
        },
        stalls: NO_STALLS,
        lossRatio: NO_LOSS,
        bytesPerSecond: UNCAPPED,
        queueLimitMs: UNBOUNDED_QUEUE,
        payloadBytes: DEFAULT_PAYLOAD_BYTES
    }];
}

function toChosen<T>(value: T, source: string): AlmSevereFigure<T> {
    return { value, origin: 'chosen', source };
}
