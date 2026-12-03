import { AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS } from '@shared/alm/outbound/publication/al-outbound-publication-figures.ts';
import { assertBoundedHistogram } from '@shared/measurement/assert-bounded-histogram.ts';
import {
    computeBoundedHistogramRecorded,
    type BoundedHistogramRecorded
} from '@shared/measurement/bounded-histogram.ts';

/**
 * One frame a publisher's loop submitted, whether its send command passed or not: its page's session names it as the
 * sender on a subscriber's page. Every figure of the split times a frame by this one clock reading.
 */
export interface PublicationWorkloadSend {
    readonly senderId: string;
    readonly seq: number;
    /** The publisher's clock when its loop child for the frame started. */
    readonly sentAtEpochMs: number;
}

/** One copy of a frame a subscriber's page logged. */
export interface PublicationWorkloadArrival {
    readonly senderId: string;
    readonly seq: number;
    /** The subscriber's clock when its event log recorded the copy. */
    readonly atEpochMs: number;
}

/**
 * One cycle of a churner as its command results time it, each on the churner's clock. A membership churner leaves with
 * a close and rejoins with a connect, back once its accepted-layout gate passes; a subscription churner leaves with an
 * unsubscribe and rejoins with a subscribe, back once that subscribe returns its election active.
 */
export interface PublicationWorkloadChurnCycleTimes {
    /** The start of the cycle's close, or of its unsubscribe. */
    readonly leftAtEpochMs: number;
    /** The end of the close, once the page has left the room and disconnected, or the unsubscribe's return. */
    readonly leftEndedAtEpochMs: number;
    /** The start of the rejoin's connect, or of its subscribe. */
    readonly rejoinStartedAtEpochMs: number;
    /** The end of the cycle's accepted-layout gate, or of its subscribe: the churner is back. */
    readonly readyAtEpochMs: number;
}

export interface PublicationWorkloadChurnerTimeline {
    /** Every frame of every publisher of the churner's room. */
    readonly sends: readonly PublicationWorkloadSend[];
    readonly arrivals: readonly PublicationWorkloadArrival[];
    readonly cycles: readonly PublicationWorkloadChurnCycleTimes[];
    /** The sequence numbers no subscriber is to get: over `ws` those the point's seeded loss drops, else none. */
    readonly lostSequenceNumbers: readonly number[];
}

/**
 * What one churner was owed and got. It is owed a frame its room's loop submitted before its first leave or after a
 * cycle's ready point, unless the point's loss drops it; it is owed no frame submitted between a leave and the next
 * ready point. A copy of a frame no publisher of the room submitted counts as a copy, never as an owed frame. The split
 * judges nothing.
 */
export interface PublicationWorkloadChurnerSplit {
    readonly owedFrames: number;
    /** The owed frames of which a copy is on the log. */
    readonly owedDelivered: number;
    /**
     * The copies the log recorded while the page was away, counted as rows, one per copy: from a cycle's end of leave to
     * its rejoin's start.
     */
    readonly copiesWhileAway: number;
    readonly cycles: readonly PublicationWorkloadChurnCycleFigures[];
    /** The age of each owed frame's first copy: the log's clock less the frame's loop child's start. */
    readonly owedAgeMs: BoundedHistogramRecorded;
}

export interface PublicationWorkloadChurnCycleFigures {
    readonly leftAtEpochMs: number;
    readonly rejoinStartedAtEpochMs: number;
    readonly readyAtEpochMs: number;
    readonly rejoinToReadyMs: number;
    /** From the rejoin's start to the first copy of a frame submitted at or after it; `null` where none arrived. */
    readonly rejoinToFirstFrameMs: number | null;
    /** The frames submitted between the rejoin's start and the ready point that arrived, and those that did not. */
    readonly deliveredBeforeReady: number;
    readonly missedBeforeReady: number;
    /**
     * The owed frames sent after the ready point and before the next leave, or after it for the last cycle: 0 says the
     * cycle measured nothing after its rejoin.
     */
    readonly owedAfterReady: number;
}

/** What a cycle's figures are read from: the frames owed to anyone, the log, and each frame's first copy on it. */
interface CycleLog {
    /** Every frame but those a loss drops. */
    readonly sends: readonly PublicationWorkloadSend[];
    readonly arrivals: readonly PublicationWorkloadArrival[];
    readonly firstArrivals: ReadonlyMap<string, PublicationWorkloadArrival>;
    /** Each frame's loop child's start, by sender and sequence number. */
    readonly sentAtEpochMs: ReadonlyMap<string, number>;
    /** The next cycle's leave, or no end after the last cycle. */
    readonly nextLeftAtEpochMs: number;
}

export function computePublicationWorkloadChurnerSplit(
    timeline: PublicationWorkloadChurnerTimeline
): PublicationWorkloadChurnerSplit {
    const lost = new Set(timeline.lostSequenceNumbers);
    const sends = timeline.sends.filter((send) => !lost.has(send.seq));
    const firstArrivals = toFirstArrivals(timeline.arrivals);
    const sentAtEpochMs = new Map(timeline.sends.map((send) => [toFrameKey(send), send.sentAtEpochMs]));
    const owed = sends.filter((send) => isOwed(send, timeline.cycles));
    const owedAges = owed.flatMap((send) => {
        const first = firstArrivals.get(toFrameKey(send));
        return first === undefined ? [] : [first.atEpochMs - send.sentAtEpochMs];
    });
    return {
        owedFrames: owed.length,
        owedDelivered: owedAges.length,
        copiesWhileAway:
            timeline.arrivals.filter((arrival) =>
                timeline.cycles.some((cycle) =>
                    isWithin(arrival.atEpochMs, cycle.leftEndedAtEpochMs, cycle.rejoinStartedAtEpochMs)
                )
            ).length,
        cycles: timeline.cycles.map((cycle, index) =>
            computeCycleFigures(cycle, {
                sends,
                arrivals: timeline.arrivals,
                firstArrivals,
                sentAtEpochMs,
                nextLeftAtEpochMs: timeline.cycles[index + 1]?.leftAtEpochMs ?? Number.POSITIVE_INFINITY
            })
        ),
        owedAgeMs: computeBoundedHistogramRecorded(
            assertBoundedHistogram(AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS, 'AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS'),
            owedAges
        )
    };
}

/** The copies of a frame beyond its first, a frame named by its sender and its sequence number. */
export function computePublicationWorkloadDuplicateArrivals(arrivals: readonly PublicationWorkloadArrival[]): number {
    return arrivals.length - toFirstArrivals(arrivals).size;
}

/** The stretches are before the first leave, between each ready point and the next leave, and after the last ready. */
function isOwed(send: PublicationWorkloadSend, cycles: readonly PublicationWorkloadChurnCycleTimes[]): boolean {
    const readyPoints = [Number.NEGATIVE_INFINITY, ...cycles.map((cycle) => cycle.readyAtEpochMs)];
    const leaves = [...cycles.map((cycle) => cycle.leftAtEpochMs), Number.POSITIVE_INFINITY];
    return readyPoints.some((readyAtEpochMs, index) => isWithin(send.sentAtEpochMs, readyAtEpochMs, leaves[index]));
}

function computeCycleFigures(
    cycle: PublicationWorkloadChurnCycleTimes,
    log: CycleLog
): PublicationWorkloadChurnCycleFigures {
    const { rejoinStartedAtEpochMs, readyAtEpochMs } = cycle;
    const beforeReady = log.sends.filter((send) =>
        isWithin(send.sentAtEpochMs, rejoinStartedAtEpochMs, readyAtEpochMs)
    );
    const deliveredBeforeReady = beforeReady.filter((send) => log.firstArrivals.has(toFrameKey(send))).length;
    const firstFrameAtEpochMs = log.arrivals
        .filter((arrival) =>
            arrival.atEpochMs >= rejoinStartedAtEpochMs &&
            (log.sentAtEpochMs.get(toFrameKey(arrival)) ?? Number.NEGATIVE_INFINITY) >= rejoinStartedAtEpochMs
        )
        .reduce<number | null>(
            (first, arrival) => first === null ? arrival.atEpochMs : Math.min(first, arrival.atEpochMs),
            null
        );
    return {
        leftAtEpochMs: cycle.leftAtEpochMs,
        rejoinStartedAtEpochMs,
        readyAtEpochMs,
        rejoinToReadyMs: readyAtEpochMs - rejoinStartedAtEpochMs,
        rejoinToFirstFrameMs: firstFrameAtEpochMs === null ? null : firstFrameAtEpochMs - rejoinStartedAtEpochMs,
        deliveredBeforeReady,
        missedBeforeReady: beforeReady.length - deliveredBeforeReady,
        owedAfterReady: log.sends.filter((send) => isWithin(send.sentAtEpochMs, readyAtEpochMs, log.nextLeftAtEpochMs))
            .length
    };
}

/**
 * Each frame's earliest copy on the log, by sender and sequence number. A later entry of a map replaces an earlier one,
 * so the copies go in latest first, and of two logged at once the one earlier on the log goes in last.
 */
function toFirstArrivals(
    arrivals: readonly PublicationWorkloadArrival[]
): ReadonlyMap<string, PublicationWorkloadArrival> {
    const latestFirst = arrivals.toReversed().toSorted((left, right) => right.atEpochMs - left.atEpochMs);
    return new Map(latestFirst.map((arrival) => [toFrameKey(arrival), arrival]));
}

function toFrameKey(frame: Pick<PublicationWorkloadSend, 'senderId' | 'seq'>): string {
    return JSON.stringify([frame.senderId, frame.seq]);
}

/** In the half-open interval `[from, until)`. */
function isWithin(epochMs: number, from: number, until: number): boolean {
    return epochMs >= from && epochMs < until;
}
