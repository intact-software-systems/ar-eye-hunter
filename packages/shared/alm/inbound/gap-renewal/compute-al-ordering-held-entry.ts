import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALOrderingObservation, ALOrderingTrackSnapshot, ALSeqRange } from '../../../al-contracts/al-runtime.ts';
import { isALOrderingSnapshotLive } from '../../../al-contracts/al-runtime.ts';
import { computeALOrderingEntry } from '../../compute-al-ordering-observation.ts';
import {
    computeALInboundWaitedSeq,
    toALInboundBufferedPriorSeqs,
    type ALInboundBufferedCopy
} from '../admission/al-inbound-delivery-progress.ts';
import {
    isALOrderingTrackStartOwed,
    toALOrderingTrackStartSeq,
    type ALOrderingTrackStartInput
} from '../admission/is-al-ordering-track-start-owed.ts';
import type { ALOrderingObserver } from '../admission/resolve-al-ordering-observer-role.ts';

/** A gap timer's range, and the copy that revealed it with what that copy's plan says. */
export interface ALOrderingHeldStartRangeInput {
    readonly range: ALSeqRange;
    readonly start: ALOrderingTrackStartInput;
}

export interface ComputeALOrderingHeldEntryInput {
    readonly trackKey: string;
    /** Whether the timer holds the track's start, as the admission that armed it decided. */
    readonly heldStart: boolean;
    readonly selfPeerId: string;
    /** Which tracks the runtime observes: the WS server reads each buffered WS-leg copy's carrier prior. */
    readonly observer: ALOrderingObserver;
    /** The track as the store holds it. */
    readonly snapshot: ALOrderingTrackSnapshot | undefined;
    /** The track's buffered copies whose slots are still live, in sequence order. */
    readonly live: readonly ALInboundBufferedCopy[];
    readonly nowMs: number;
    readonly trackTtlMs: number;
}

/**
 * Where a bounded hold ends its track: `entered` at the lowest live buffered copy, which is released with every live
 * successor the run reaches past only expired copies, the position also passing the expired copies after the run, or
 * `passed` when every buffered copy expired, releasing nothing.
 */
export type ALOrderingHeldEntry =
    | Readonly<{
        kind: 'entered';
        trackKey: string;
        /** The position the hold ended from: `0` at a start, the last sequence delivered in order above it. */
        previousPosition: number;
        /** The sequences the end passed that no copy of the track holds, and no live copy steps over: given up. */
        gaveUpSeqs: readonly number[];
        /** The buffered sequences the end passed whose copies are gone, and no live copy steps over: they expired. */
        passedSeqs: readonly number[];
        /** The lowest live copy, which the track enters at. */
        msg: ALMessage;
        observation: ALOrderingObservation;
        nextSnapshot: ALOrderingTrackSnapshot;
        /** Each released copy reached past expired ones, by its sequence: the released copy it now follows. */
        passedPriorSeqs: Readonly<Record<number, number>>;
        /** The run's last copy, by its sequence, where expired copies follow it: the sequence its completion reaches. */
        completesThrough: Readonly<Record<number, number>>;
    }>
    | Readonly<{
        kind: 'passed';
        trackKey: string;
        previousPosition: number;
        gaveUpSeqs: readonly number[];
        passedSeqs: readonly number[];
        nextSnapshot: ALOrderingTrackSnapshot;
    }>;

/**
 * Whether a gap timer holds a track's start: the range from the start's first sequence (`toALOrderingTrackStartSeq`)
 * that the first copy of a track revealed where it owed the peer the start: `1..p` at a session, the carrier prior's
 * one WS send at the WS server. The admission that arms the timer decides it once and the timer carries it; that timer lives
 * for the track's ordering TTL, whatever its copy's lifetime, so the hold always ends, and it retains no message.
 */
export function isALOrderingHeldStartRange(input: ALOrderingHeldStartRangeInput): boolean {
    return input.range.from === toALOrderingTrackStartSeq(input.start) && isALOrderingTrackStartOwed(input.start);
}

/**
 * The bounded hold. When a gap's last renewal falls due unanswered, the track gives up the missing sequences above its
 * position: it passes every buffered sequence whose copy is gone and enters at its lowest live copy, releasing it and
 * each live successor the run reaches across nothing but gone copies; with no live copy it passes the buffered
 * sequences and releases nothing, so its next copy follows in order. A copy below the new position that arrives later
 * is stale, as at any entry.
 *
 * On a track that has delivered nothing (position `0`) the hold ends only for a timer that holds the start, and at the
 * WS server passes every buffered sequence (D713). Above a position only a browser session ends it (D1109): there, and
 * at its start, it reaches only across the buffered run that follows the gap, so one end passes one gap; the timer
 * runs it again for the next gap through its own range. The copy it enters at waits on the delivery at the position,
 * as an omission waits on its prior. `undefined`, keeping today's behaviour, for any
 * other track or timer. The track alone decides it: the copy that revealed the gap need not be held any more.
 */
export function computeALOrderingHeldEntry(input: ComputeALOrderingHeldEntryInput): ALOrderingHeldEntry | undefined {
    const { trackKey } = input;
    const snapshot = isALOrderingSnapshotLive(input.snapshot, input.trackTtlMs, input.nowMs)
        ? input.snapshot
        : undefined;
    if (snapshot === undefined || snapshot.bufferedSeqs.length === 0 || !isALOrderingHoldEnding(input, snapshot)) {
        return undefined;
    }
    const previousPosition = snapshot.lastContiguousSeq;
    const reachedThrough = computeReachedThrough(snapshot, input.live, input.observer);
    const [lowest, ...successors] = input.live.filter((copy) => copy.seq > previousPosition);
    if (lowest === undefined || lowest.seq > reachedThrough) {
        return {
            kind: 'passed',
            trackKey,
            previousPosition,
            ...computePassedSkips(snapshot, input.live, reachedThrough),
            nextSnapshot: {
                lastContiguousSeq: reachedThrough,
                bufferedSeqs: snapshot.bufferedSeqs.filter((seq) => seq > reachedThrough),
                updatedAtMs: input.nowMs
            }
        };
    }
    const liveSeqs = input.live.map((copy) => copy.seq);
    const session = input.observer !== 'every-track';
    const passed = computePassedPriorSeqs(input.live, snapshot.bufferedSeqs, session);
    const priorSeqs = toALInboundBufferedPriorSeqs({
        buffered: input.live,
        bufferedSeqs: snapshot.bufferedSeqs,
        selfPeerId: input.selfPeerId,
        observer: input.observer,
        lastContiguousSeq: previousPosition
    });
    // An owed start held only where the copy's plan repairs gaps, is not latest-wins and its track was not evicted.
    const { observation, nextSnapshot } = computeALOrderingEntry({
        msg: lowest.msg,
        selfPeerId: input.selfPeerId,
        observer: input.observer,
        evictedTrack: false,
        latestWins: false,
        repairsGaps: true,
        snapshot: { ...snapshot, bufferedSeqs: successors.map((copy) => copy.seq) },
        nowMs: input.nowMs,
        trackTtlMs: input.trackTtlMs,
        bufferedPriorSeqs: {
            ...priorSeqs,
            ...Object.fromEntries(Object.entries(passed).map(([seq, priorSeq]) => [seq, [priorSeq]]))
        },
        apply: true,
        role: 'recipient'
    });
    if (nextSnapshot === undefined || observation.seq === undefined) {
        return undefined;
    }
    const releasedThrough = nextSnapshot.lastContiguousSeq;
    const lastContiguousSeq = computeExpiredRunEnd(releasedThrough, snapshot.bufferedSeqs, liveSeqs);
    return {
        kind: 'entered',
        trackKey,
        previousPosition,
        ...computePassedSkips(snapshot, input.live, lastContiguousSeq),
        msg: lowest.msg,
        observation: {
            ...observation,
            // Above a position the entered copy is delivered after the one there, which it now follows.
            ...(previousPosition === 0 ? {} : { status: 'omitted', priorSeq: previousPosition }),
            expectedSeq: lastContiguousSeq + 1,
            lastContiguousSeq,
            releasableSeqs: [observation.seq, ...observation.releasableSeqs]
        },
        // A session keeps the buffered sequences above the new position, expired ones included: a later end passes them.
        nextSnapshot: {
            ...nextSnapshot,
            lastContiguousSeq,
            bufferedSeqs: session
                ? snapshot.bufferedSeqs.filter((seq) => seq > lastContiguousSeq)
                : nextSnapshot.bufferedSeqs
        },
        passedPriorSeqs: Object.fromEntries(
            Object.entries(passed).filter(([seq]) => observation.releasableSeqs.includes(Number(seq)))
        ),
        completesThrough: lastContiguousSeq > releasedThrough ? { [releasedThrough]: lastContiguousSeq } : {}
    };
}

/** Whether the timer ends the hold on the track as it stands: a held start at `0`, and any gap above it at a session. */
function isALOrderingHoldEnding(input: ComputeALOrderingHeldEntryInput, snapshot: ALOrderingTrackSnapshot): boolean {
    return input.heldStart && (snapshot.lastContiguousSeq === 0 || input.observer !== 'every-track');
}

/**
 * The highest sequence the hold's end may pass: at the WS server's `0` the top buffered sequence; otherwise the end of
 * the run of consecutive buffered sequences that starts at the lowest one, carried on past a live copy whose record
 * names a prior the run reaches, since nothing between them is this session's; beyond that another gap opens, which
 * the next end passes.
 */
function computeReachedThrough(
    snapshot: ALOrderingTrackSnapshot,
    live: readonly ALInboundBufferedCopy[],
    observer: ALOrderingObserver
): number {
    const buffered = [...snapshot.bufferedSeqs].sort((a, b) => a - b);
    if (snapshot.lastContiguousSeq === 0 && observer === 'every-track') {
        return buffered.at(-1)!;
    }
    let reachedThrough = buffered[0]!;
    for (;;) {
        const next = buffered.includes(reachedThrough + 1)
            ? reachedThrough + 1
            : live.find((copy) => copy.seq > reachedThrough && toWaitedSeq(copy) <= reachedThrough)?.seq;
        if (next === undefined) {
            return reachedThrough;
        }
        reachedThrough = next;
    }
}

/**
 * What the end states for the sequences it passes above the position through `passedThrough`: those no copy of the
 * track holds were given up, the buffered ones whose copies are gone expired. A sequence a live copy's record steps
 * over is not this session's, or was stated when a newer message of its key replaced it.
 */
function computePassedSkips(
    snapshot: ALOrderingTrackSnapshot,
    live: readonly ALInboundBufferedCopy[],
    passedThrough: number
): Readonly<{ gaveUpSeqs: readonly number[]; passedSeqs: readonly number[]; }> {
    const passed = Array.from(
        { length: Math.max(0, passedThrough - snapshot.lastContiguousSeq) },
        (_, offset) => snapshot.lastContiguousSeq + 1 + offset
    ).filter((seq) => !live.some((copy) => copy.seq === seq || (toWaitedSeq(copy) < seq && seq < copy.seq)));
    return {
        gaveUpSeqs: passed.filter((seq) => !snapshot.bufferedSeqs.includes(seq)),
        passedSeqs: passed.filter((seq) => snapshot.bufferedSeqs.includes(seq))
    };
}

function toWaitedSeq(copy: ALInboundBufferedCopy): number {
    return computeALInboundWaitedSeq(copy.plan.orderingRuntime, copy.seq);
}

/** The released run's end moved past each expired buffered copy that follows it: none of them will be delivered. */
function computeExpiredRunEnd(
    releasedThrough: number,
    bufferedSeqs: readonly number[],
    liveSeqs: readonly number[]
): number {
    const expired = new Set(bufferedSeqs.filter((seq) => !liveSeqs.includes(seq)));
    let passedThrough = releasedThrough;
    while (expired.has(passedThrough + 1)) {
        passedThrough += 1;
    }
    return passedThrough;
}

/**
 * Each live copy released after the previous live one, by that copy's prior: every sequence between them is buffered
 * and gone, or, at a session, one its record says is not the session's.
 */
function computePassedPriorSeqs(
    live: readonly ALInboundBufferedCopy[],
    bufferedSeqs: readonly number[],
    session: boolean
): Readonly<Record<number, number>> {
    const buffered = new Set(bufferedSeqs);
    return Object.fromEntries(live.flatMap((copy, index) => {
        const previous = live[index - 1]?.seq;
        const between = previous === undefined
            ? []
            : Array.from({ length: copy.seq - previous - 1 }, (_, k) => previous + 1 + k);
        const waitedSeq = toWaitedSeq(copy);
        return between.length > 0 && between.every((seq) => buffered.has(seq) || (session && seq > waitedSeq))
            ? [[copy.seq, previous]]
            : [];
    }));
}
