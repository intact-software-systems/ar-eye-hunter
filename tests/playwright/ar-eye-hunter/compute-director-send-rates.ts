/**
 * Figures for the AR Eye director's send rates, from what a run saw at each page's sockets.
 *
 * Every count here is an arrival at, or a departure from, a page's WebSocket or RTC data channel. None is a delivery to
 * the application: a frame the receiver's edge order drops as late, or its duplicate filter drops, counts as received.
 */

export type DirectorMessageKind = 'event' | 'snapshot' | 'heartbeat' | 'intent' | 'live';
export type DirectorFigureKind = Exclude<DirectorMessageKind, 'intent'>;
export type FrameCarrier = 'ws' | 'rtc';
export type FrameDirection = 'sent' | 'received';

/** One ALM message of a director type in one frame. A message sent to two next hops is two records, one id. */
export interface DirectorFrameRecord {
    readonly pageIndex: number;
    readonly atEpochMs: number;
    readonly carrier: FrameCarrier;
    readonly direction: FrameDirection;
    readonly kind: DirectorMessageKind;
    readonly msgId: string;
    /** The whole frame's length: UTF-8 bytes of a text frame, byte length of a binary one. */
    readonly frameBytes: number;
}

/** Every frame, tracked or not, one page moved over one lane in one wall-clock second. */
export interface LaneSecondCount {
    readonly pageIndex: number;
    readonly epochSecond: number;
    /** An RTC data channel's label, or `ws` for the page's WebSockets. */
    readonly lane: string;
    readonly direction: FrameDirection;
    /** Distinct channels of this label that moved a frame in this second. */
    readonly channels: number;
    readonly frames: number;
    readonly bytes: number;
}

/** A WS NACK control refusing one of the page's sends with reason `overloaded`. */
export interface OverloadedNackRecord {
    readonly pageIndex: number;
    readonly atEpochMs: number;
    /** The refused message's id, as the NACK names it. */
    readonly refusedMsgId: string;
}

/** The server's capacity counts tree as its admin realtime read returned it. */
export interface CapacityCountsTree {
    readonly [key: string]: CapacityCountsTree | number | string | boolean | null;
}

export interface CapacitySample {
    readonly atEpochMs: number;
    readonly counts: CapacityCountsTree;
}

/** What a non-director page's diagnostics showed of the director: its Fresh row and its heartbeat's age. */
export interface DirectorFreshnessSample {
    readonly pageIndex: number;
    readonly atEpochMs: number;
    readonly fresh: boolean;
    /** Undefined while the page showed no heartbeat. */
    readonly heartbeatAgeMs: number | undefined;
}

export interface DirectorSendRatesCapture {
    readonly pageCount: number;
    readonly directorPageIndex: number;
    /** Whole seconds: the series bin by window second. */
    readonly windowStartEpochMs: number;
    readonly windowEndEpochMs: number;
    /** A message offered inside the window still counts as received when it arrives this long after the window. */
    readonly arrivalGraceMs: number;
    /** The lane count, by channel label and game envelope kind, that holds the raw pose intents. */
    readonly poseLane: string;
    readonly frames: readonly DirectorFrameRecord[];
    readonly lanes: readonly LaneSecondCount[];
    readonly nacks: readonly OverloadedNackRecord[];
    readonly capacity: readonly CapacitySample[];
    readonly freshness: readonly DirectorFreshnessSample[];
}

/** The director's distinct ids of one kind, or of every figure kind together, that left it inside the window. */
export interface DirectorOfferFigures {
    /** Left on either carrier. */
    readonly offered: number;
    /** Left on a data channel: the RTC carrier admitted them. */
    readonly onRtc: number;
    /** Left on a WebSocket: the RTC carrier refused or could not route them, or the send went WS first. */
    readonly onWs: number;
    readonly offeredPerSecond: number;
    readonly onRtcPerSecond: number;
    readonly onWsPerSecond: number;
    readonly series: {
        readonly offered: readonly number[];
        readonly onRtc: readonly number[];
        readonly onWs: readonly number[];
    };
}

/** One page's arrivals of the director's offered ids of one kind. */
export interface ReceivedKindFigures {
    readonly onRtc: number;
    readonly onWs: number;
    readonly either: number;
    /** `either` over the director's offered count; 0 when it offered none. */
    readonly share: number;
    /** Arrivals on either carrier, binned by the window second the director offered the id in. */
    readonly eitherByOfferSecond: readonly number[];
}

export interface ReceiverFigures {
    readonly pageIndex: number;
    readonly event: ReceivedKindFigures;
    readonly snapshot: ReceivedKindFigures;
    readonly heartbeat: ReceivedKindFigures;
    readonly live: ReceivedKindFigures;
    /** The longest wait between first arrivals of heartbeats inside the window, its edges included. */
    readonly longestHeartbeatGapMs: number;
    readonly freshness: {
        readonly samples: number;
        /** Samples whose Fresh row said no. */
        readonly staleSamples: number;
        readonly maxHeartbeatAgeMs: number | undefined;
    };
}

/**
 * Frames one page sent on the pose-intent lane inside the window: a lane count the capture keeps by the game envelope's
 * kind, so pose intents to the director only. The director's own intents never reach a socket and count 0.
 */
export interface PoseIntentFigures {
    readonly pageIndex: number;
    readonly frames: number;
    readonly maxChannels: number;
    readonly framesPerSecond: number;
    /** `framesPerSecond` over `maxChannels`: the rate one peer was offered. */
    readonly framesPerSecondPerChannel: number;
}

export interface CarrierBytesPerSecond {
    readonly rtc: number;
    readonly ws: number;
}

export interface ServerCapacityFigures {
    readonly start: CapacitySample;
    readonly end: CapacitySample;
    /** Every numeric leaf of `end` less `start`. A peak's difference means nothing: read peaks from `end`. */
    readonly delta: CapacityCountsTree;
    /** Each later sample up to `end`: its numeric leaves that moved since the sample before, by dotted path. */
    readonly changes: readonly {
        readonly atEpochMs: number;
        readonly changed: Readonly<Record<string, number>>;
    }[];
}

export interface DirectorSendRatesFigures {
    readonly windowSeconds: number;
    /** `event` holds shots, hits, pickups and lifecycle; `live` the pose frames. */
    readonly director: Readonly<Record<DirectorFigureKind, DirectorOfferFigures>>;
    /**
     * The director topic's messages of every figure kind together (event, snapshot, heartbeat, live), one per message
     * as captured, by the carrier that took them. Not every send the RTC limiter counts: the limiter takes one token per
     * hand-off batch, and sends outside the director topic are not here.
     */
    readonly directorOwnSends: DirectorOfferFigures;
    readonly overloadedNacks: {
        readonly total: number;
        readonly series: readonly number[];
        /** Distinct offered ids of each kind an overloaded NACK refused. */
        readonly refusedOffers: Readonly<Record<DirectorFigureKind, number>>;
    };
    readonly receivers: readonly ReceiverFigures[];
    readonly poseIntents: readonly PoseIntentFigures[];
    readonly directorBytesPerSecond: {
        /** Frames carrying a director event, snapshot, heartbeat or live frame. */
        readonly directorMessages: CarrierBytesPerSecond;
        /** Every frame the director's page sent. */
        readonly allFrames: CarrierBytesPerSecond;
    };
    /** Undefined when no capacity sample was taken at or before the window's start. */
    readonly server: ServerCapacityFigures | undefined;
}

const FIGURE_KINDS: readonly DirectorFigureKind[] = ['event', 'snapshot', 'heartbeat', 'live'];

export function computeDirectorSendRates(capture: DirectorSendRatesCapture): DirectorSendRatesFigures {
    const offers = Object.fromEntries(
        FIGURE_KINDS.map((kind) => [kind, computeFirstOffers(capture, [kind])])
    ) as Record<DirectorFigureKind, ReadonlyMap<string, number>>;
    return {
        windowSeconds: computeWindowSeconds(capture),
        director: Object.fromEntries(
            FIGURE_KINDS.map((kind) => [kind, computeOfferFigures(capture, [kind], offers[kind])])
        ) as Record<DirectorFigureKind, DirectorOfferFigures>,
        directorOwnSends: computeOfferFigures(capture, FIGURE_KINDS, computeFirstOffers(capture, FIGURE_KINDS)),
        overloadedNacks: computeNackFigures(capture, offers),
        receivers: computeReceiverPages(capture).map((pageIndex) => computeReceiverFigures(capture, pageIndex, offers)),
        poseIntents: Array.from(
            { length: capture.pageCount },
            (_, pageIndex) => computePoseIntentFigures(capture, pageIndex)
        ),
        directorBytesPerSecond: computeDirectorBytes(capture),
        server: computeServerFigures(capture)
    };
}

function isInWindow(capture: DirectorSendRatesCapture, atEpochMs: number): boolean {
    return atEpochMs >= capture.windowStartEpochMs && atEpochMs < capture.windowEndEpochMs;
}

function toWindowSecond(capture: DirectorSendRatesCapture, atEpochMs: number): number {
    return Math.floor((atEpochMs - capture.windowStartEpochMs) / 1_000);
}

function computeWindowSeconds(capture: DirectorSendRatesCapture): number {
    return (capture.windowEndEpochMs - capture.windowStartEpochMs) / 1_000;
}

function computeEmptySeries(capture: DirectorSendRatesCapture): number[] {
    return Array.from({ length: computeWindowSeconds(capture) }, () => 0);
}

function resolveDirectorSends(
    capture: DirectorSendRatesCapture,
    kinds: readonly DirectorFigureKind[]
): DirectorFrameRecord[] {
    const sentKinds: readonly DirectorMessageKind[] = kinds;
    return capture.frames.filter((record) =>
        record.pageIndex === capture.directorPageIndex && record.direction === 'sent' &&
        sentKinds.includes(record.kind) &&
        isInWindow(capture, record.atEpochMs)
    );
}

/** Each offered id and the time it first left the director. */
function computeFirstOffers(
    capture: DirectorSendRatesCapture,
    kinds: readonly DirectorFigureKind[]
): ReadonlyMap<string, number> {
    const offers = new Map<string, number>();
    for (const record of resolveDirectorSends(capture, kinds)) {
        offers.set(record.msgId, Math.min(offers.get(record.msgId) ?? Infinity, record.atEpochMs));
    }
    return offers;
}

function computeOfferFigures(
    capture: DirectorSendRatesCapture,
    kinds: readonly DirectorFigureKind[],
    offers: ReadonlyMap<string, number>
): DirectorOfferFigures {
    const sends = resolveDirectorSends(capture, kinds);
    const onCarrier = (carrier: FrameCarrier) =>
        new Map(sends.filter((record) => record.carrier === carrier).map((record) => [record.msgId, record.atEpochMs]));
    const rtc = onCarrier('rtc');
    const ws = onCarrier('ws');
    const seconds = computeWindowSeconds(capture);
    return {
        offered: offers.size,
        onRtc: rtc.size,
        onWs: ws.size,
        offeredPerSecond: offers.size / seconds,
        onRtcPerSecond: rtc.size / seconds,
        onWsPerSecond: ws.size / seconds,
        series: {
            offered: computeSeries(capture, offers.values()),
            onRtc: computeSeries(capture, rtc.values()),
            onWs: computeSeries(capture, ws.values())
        }
    };
}

function computeSeries(capture: DirectorSendRatesCapture, times: Iterable<number>): number[] {
    const series = computeEmptySeries(capture);
    for (const atEpochMs of times) {
        series[toWindowSecond(capture, atEpochMs)]! += 1;
    }
    return series;
}

function computeNackFigures(
    capture: DirectorSendRatesCapture,
    offers: Readonly<Record<DirectorFigureKind, ReadonlyMap<string, number>>>
): DirectorSendRatesFigures['overloadedNacks'] {
    const nacks = capture.nacks.filter((nack) =>
        nack.pageIndex === capture.directorPageIndex && isInWindow(capture, nack.atEpochMs)
    );
    const refused = new Set(nacks.map((nack) => nack.refusedMsgId));
    return {
        total: nacks.length,
        series: computeSeries(capture, nacks.map((nack) => nack.atEpochMs)),
        refusedOffers: Object.fromEntries(
            FIGURE_KINDS.map((kind) => [kind, [...offers[kind].keys()].filter((msgId) => refused.has(msgId)).length])
        ) as Record<DirectorFigureKind, number>
    };
}

function computeReceiverPages(capture: DirectorSendRatesCapture): number[] {
    return Array.from({ length: capture.pageCount }, (_, pageIndex) => pageIndex)
        .filter((pageIndex) => pageIndex !== capture.directorPageIndex);
}

function computeReceiverFigures(
    capture: DirectorSendRatesCapture,
    pageIndex: number,
    offers: Readonly<Record<DirectorFigureKind, ReadonlyMap<string, number>>>
): ReceiverFigures {
    const samples = capture.freshness.filter((sample) =>
        sample.pageIndex === pageIndex && isInWindow(capture, sample.atEpochMs)
    );
    const ages = samples.flatMap((sample) => sample.heartbeatAgeMs === undefined ? [] : [sample.heartbeatAgeMs]);
    return {
        pageIndex,
        event: computeReceivedKind(capture, pageIndex, 'event', offers.event),
        snapshot: computeReceivedKind(capture, pageIndex, 'snapshot', offers.snapshot),
        heartbeat: computeReceivedKind(capture, pageIndex, 'heartbeat', offers.heartbeat),
        live: computeReceivedKind(capture, pageIndex, 'live', offers.live),
        longestHeartbeatGapMs: computeLongestHeartbeatGap(capture, pageIndex),
        freshness: {
            samples: samples.length,
            staleSamples: samples.filter((sample) => !sample.fresh).length,
            maxHeartbeatAgeMs: ages.length === 0 ? undefined : Math.max(...ages)
        }
    };
}

function resolveArrivals(
    capture: DirectorSendRatesCapture,
    pageIndex: number,
    kind: DirectorFigureKind
): DirectorFrameRecord[] {
    return capture.frames.filter((record) =>
        record.pageIndex === pageIndex && record.direction === 'received' && record.kind === kind
    );
}

function computeReceivedKind(
    capture: DirectorSendRatesCapture,
    pageIndex: number,
    kind: DirectorFigureKind,
    offers: ReadonlyMap<string, number>
): ReceivedKindFigures {
    const lastArrival = capture.windowEndEpochMs + capture.arrivalGraceMs;
    const arrivals = resolveArrivals(capture, pageIndex, kind).filter((record) =>
        offers.has(record.msgId) && record.atEpochMs >= capture.windowStartEpochMs && record.atEpochMs < lastArrival
    );
    const onCarrier = (carrier: FrameCarrier) =>
        new Set(arrivals.filter((record) => record.carrier === carrier).map((record) => record.msgId));
    const either = new Set(arrivals.map((record) => record.msgId));
    return {
        onRtc: onCarrier('rtc').size,
        onWs: onCarrier('ws').size,
        either: either.size,
        share: offers.size === 0 ? 0 : either.size / offers.size,
        eitherByOfferSecond: computeSeries(capture, [...either].map((msgId) => offers.get(msgId)!))
    };
}

function computeLongestHeartbeatGap(capture: DirectorSendRatesCapture, pageIndex: number): number {
    const firstArrivals = new Map<string, number>();
    for (const record of resolveArrivals(capture, pageIndex, 'heartbeat')) {
        if (isInWindow(capture, record.atEpochMs)) {
            firstArrivals.set(record.msgId, Math.min(firstArrivals.get(record.msgId) ?? Infinity, record.atEpochMs));
        }
    }
    const edges = [
        capture.windowStartEpochMs,
        ...[...firstArrivals.values()].sort((left, right) => left - right),
        capture.windowEndEpochMs
    ];
    return Math.max(...edges.slice(1).map((atEpochMs, index) => atEpochMs - edges[index]!));
}

function resolveLaneSeconds(capture: DirectorSendRatesCapture, pageIndex: number): LaneSecondCount[] {
    return capture.lanes.filter((count) =>
        count.pageIndex === pageIndex && count.direction === 'sent' &&
        isInWindow(capture, count.epochSecond * 1_000)
    );
}

function computePoseIntentFigures(capture: DirectorSendRatesCapture, pageIndex: number): PoseIntentFigures {
    const seconds = computeWindowSeconds(capture);
    const counts = resolveLaneSeconds(capture, pageIndex).filter((count) => count.lane === capture.poseLane);
    const frames = sum(counts.map((count) => count.frames));
    const maxChannels = Math.max(0, ...counts.map((count) => count.channels));
    return {
        pageIndex,
        frames,
        maxChannels,
        framesPerSecond: frames / seconds,
        framesPerSecondPerChannel: maxChannels === 0 ? 0 : frames / seconds / maxChannels
    };
}

function computeDirectorBytes(capture: DirectorSendRatesCapture): DirectorSendRatesFigures['directorBytesPerSecond'] {
    const seconds = computeWindowSeconds(capture);
    const messages = resolveDirectorSends(capture, FIGURE_KINDS);
    const lanes = resolveLaneSeconds(capture, capture.directorPageIndex);
    const messageBytes = (carrier: FrameCarrier) =>
        sum(messages.filter((record) => record.carrier === carrier).map((record) => record.frameBytes)) / seconds;
    return {
        directorMessages: { rtc: messageBytes('rtc'), ws: messageBytes('ws') },
        allFrames: {
            // A label with a colon is a game lane's count by envelope kind, which repeats the lane's own count.
            rtc: sum(
                lanes.filter((count) => count.lane !== 'ws' && !count.lane.includes(':')).map((count) => count.bytes)
            ) /
                seconds,
            ws: sum(lanes.filter((count) => count.lane === 'ws').map((count) => count.bytes)) / seconds
        }
    };
}

function computeServerFigures(capture: DirectorSendRatesCapture): ServerCapacityFigures | undefined {
    const atOrBefore = (atEpochMs: number) => capture.capacity.filter((sample) => sample.atEpochMs <= atEpochMs);
    const preceding = atOrBefore(capture.windowStartEpochMs);
    const start = preceding[preceding.length - 1];
    const throughEnd = atOrBefore(capture.windowEndEpochMs);
    const end = throughEnd[throughEnd.length - 1];
    if (start === undefined || end === undefined) {
        return undefined;
    }
    const window = throughEnd.slice(preceding.length - 1);
    return {
        start,
        end,
        delta: computeCountsDelta(end.counts, start.counts),
        changes: window.slice(1).map((sample, index) => ({
            atEpochMs: sample.atEpochMs,
            changed: computeChangedLeaves(sample.counts, window[index]!.counts, '')
        }))
    };
}

function computeCountsDelta(end: CapacityCountsTree, start: CapacityCountsTree): CapacityCountsTree {
    return Object.fromEntries(
        Object.entries(end).map(([key, value]) => {
            const before = start[key];
            if (typeof value === 'number') {
                return [key, typeof before === 'number' ? value - before : value];
            }
            return [key, isCountsTree(value) && isCountsTree(before) ? computeCountsDelta(value, before) : value];
        })
    );
}

function computeChangedLeaves(
    later: CapacityCountsTree,
    earlier: CapacityCountsTree,
    prefix: string
): Record<string, number> {
    return Object.fromEntries(
        Object.entries(later).flatMap(([key, value]) => {
            const path = `${prefix}${key}`;
            const before = earlier[key];
            if (typeof value === 'number') {
                const change = value - (typeof before === 'number' ? before : 0);
                return change === 0 ? [] : [[path, change]];
            }
            return isCountsTree(value)
                ? Object.entries(computeChangedLeaves(value, isCountsTree(before) ? before : {}, `${path}.`))
                : [];
        })
    );
}

function isCountsTree(value: CapacityCountsTree[string] | undefined): value is CapacityCountsTree {
    return typeof value === 'object' && value !== null;
}

function sum(values: readonly number[]): number {
    return values.reduce((total, value) => total + value, 0);
}
