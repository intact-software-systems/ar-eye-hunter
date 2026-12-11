import type { ALMessage } from '../al-contracts/al-contract.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../al-contracts/al-message-resource-limits.ts';
import type {
    ALOrderingObservation,
    ALOrderingObserverRole,
    ALOrderingTrackSnapshot,
    ALSeqRange
} from '../al-contracts/al-runtime.ts';
import { isALOrderingSnapshotLive, toALOrderingTrackKey } from '../al-contracts/al-runtime.ts';
import { isALOrderingTrackStartOwed } from './inbound/admission/is-al-ordering-track-start-owed.ts';
import {
    computeALOrderingMissingSpan,
    resolveALOrderingObserverPriorSeq,
    type ALOrderingMissingSpan,
    type ALOrderingObserver
} from './inbound/admission/resolve-al-ordering-observer-role.ts';

export interface ComputeALOrderingObservationInput {
    readonly snapshot: ALOrderingTrackSnapshot | undefined;
    readonly msg: ALMessage;
    readonly nowMs: number;
    readonly trackTtlMs: number;
    readonly apply: boolean;
    readonly role: ALOrderingObserverRole;
    /** Which tracks the runtime observes: the WS server, observing every track, reads a WS-leg copy's carrier prior. */
    readonly observer: ALOrderingObserver;
    readonly selfPeerId: string;
    /** Each live buffered copy's own prior for this receiver, by its sequence; a copy without a record has none. */
    readonly bufferedPriorSeqs: Readonly<Record<number, number>>;
    /** The buffered sequences whose copies are still live; any other buffered sequence expired and is never delivered. */
    readonly liveBufferedSeqs: readonly number[];
    /** Whether the store evicted this track's snapshot at its cap: a position it forgot, not one it never held. */
    readonly evictedTrack: boolean;
    /** Whether the copy's plan supersedes by latest-wins: a predecessor it replaced was never owed to anyone. */
    readonly latestWins: boolean;
    /** Whether the copy's plan repairs gaps: one that repairs none plans no gap NACK, so it can never ask for a start. */
    readonly repairsGaps: boolean;
}

export interface ALOrderingAcceptance {
    readonly observation: ALOrderingObservation;
    readonly nextSnapshot?: ALOrderingTrackSnapshot;
}

interface ALOrderingTrackInput {
    readonly input: ComputeALOrderingObservationInput;
    readonly trackKey: string;
    readonly seq: number;
    readonly snapshot: ALOrderingTrackSnapshot | undefined;
    readonly expectedSeq: number;
    /** The record's prior for this receiver; `undefined` when no authority recorded the copy. */
    readonly priorSeq: number | undefined;
}

const UNTRACKED: ALOrderingAcceptance = Object.freeze({
    observation: Object.freeze({
        status: 'untracked',
        missingRanges: Object.freeze([]),
        releasableSeqs: Object.freeze([])
    })
});

/**
 * A recipient opens a recorded track at its first copy (`entered`) unless that copy's record names sends before it that
 * the recipient is owed and can still ask for: then it opens the track at position 0 and asks the gap up to the
 * record's prior. It delivers a copy whose record names its own position as the prior (`omitted`), and asks for a gap
 * that ends at a prior ahead of it. A prior behind its position, or `0` on a track it holds, says nothing it does not
 * know, so today's rule from its own position applies, as it does to a copy no authority recorded.
 */
export function computeALOrderingObservation(input: ComputeALOrderingObservationInput): ALOrderingAcceptance {
    const track = toOrderingTrack(input);
    if (track === undefined) {
        return UNTRACKED;
    }
    const { seq, snapshot } = track;
    if (input.role === 'witness') {
        return computeWitnessedOrdering(track);
    }
    // Inspect lengths and numeric distance before allocating a set or enumerating a repair gap.
    if ((snapshot?.bufferedSeqs.length ?? 0) > AL_MESSAGE_RESOURCE_LIMITS.bufferedMessages) {
        return toOrderingNoop(track, 'resync-required');
    }
    if (track.priorSeq !== undefined && snapshot === undefined && !isALOrderingTrackStartOwed(input)) {
        return computeContiguousOrdering(track, 'entered');
    }
    if (snapshot && seq <= snapshot.lastContiguousSeq) {
        return toOrderingNoop(track, seq === snapshot.lastContiguousSeq ? 'duplicate' : 'stale');
    }
    if (snapshot?.bufferedSeqs.includes(seq)) {
        return toOrderingNoop(track, 'duplicate');
    }
    return computeTrackedOrdering(track);
}

/**
 * The copy's track entered at the copy, the snapshot's buffered copies that follow it released: what a recipient
 * observes where nothing before the copy is owed to it. A copy with no track is untracked.
 */
export function computeALOrderingEntry(input: ComputeALOrderingObservationInput): ALOrderingAcceptance {
    const track = toOrderingTrack(input);
    return track === undefined ? UNTRACKED : computeContiguousOrdering(track, 'entered');
}

/**
 * The copy on its track, against the snapshot only while it is live; `undefined` for a copy with no track, or for a peer
 * that observes it on none.
 */
function toOrderingTrack(input: ComputeALOrderingObservationInput): ALOrderingTrackInput | undefined {
    const trackKey = toALOrderingTrackKey(input.msg);
    const seq = input.msg.ordering?.seq;
    if (trackKey === undefined || seq === undefined || input.role === 'none') {
        return undefined;
    }
    const snapshot = isALOrderingSnapshotLive(input.snapshot, input.trackTtlMs, input.nowMs)
        ? input.snapshot
        : undefined;
    return {
        input,
        trackKey,
        seq,
        snapshot,
        expectedSeq: snapshot ? Math.min(Number.MAX_SAFE_INTEGER, snapshot.lastContiguousSeq + 1) : 1,
        priorSeq: resolveALOrderingObserverPriorSeq({
            msg: input.msg,
            selfPeerId: input.selfPeerId,
            observer: input.observer,
            lastContiguousSeq: snapshot?.lastContiguousSeq ?? 0,
            liveBufferedSeqs: input.liveBufferedSeqs
        })
    };
}

/** A tracked copy above the receiver's position: in order, an omission, or a gap ending at the record's prior. */
function computeTrackedOrdering(track: ALOrderingTrackInput): ALOrderingAcceptance {
    const lastContiguousSeq = track.snapshot?.lastContiguousSeq ?? 0;
    const missing = computeALOrderingMissingSpan({
        msg: track.input.msg,
        observer: track.input.observer,
        seq: track.seq,
        priorSeq: track.priorSeq,
        lastContiguousSeq,
        expectedSeq: track.expectedSeq,
        snapshot: track.snapshot,
        bufferedPriorSeqs: track.input.bufferedPriorSeqs
    });
    if (missing.through - (missing.from - 1) > AL_MESSAGE_RESOURCE_LIMITS.repairWindow) {
        return toOrderingNoop(track, 'resync-required');
    }
    if (missing.through > lastContiguousSeq) {
        return computeGapOrdering(track, missing);
    }
    return computeContiguousOrdering(track, track.seq > track.expectedSeq ? 'omitted' : 'in-order');
}

/**
 * The copy delivered and the buffered copies it releases, in order. The new position passes every expired buffered
 * sequence below it, which no delivery will reach; a live one is never passed, since a copy follows each live copy
 * below it.
 */
function computeContiguousOrdering(
    track: ALOrderingTrackInput,
    status: 'in-order' | 'entered' | 'omitted'
): ALOrderingAcceptance {
    const buffered = new Set(track.snapshot?.bufferedSeqs ?? []);
    const releasableSeqs: number[] = [];
    let lastContiguousSeq = track.seq;
    let released = resolveReleasableSeq(track, buffered, lastContiguousSeq);
    while (released !== undefined) {
        lastContiguousSeq = released;
        buffered.delete(released);
        releasableSeqs.push(released);
        released = resolveReleasableSeq(track, buffered, lastContiguousSeq);
    }
    const live = new Set(track.input.liveBufferedSeqs);
    const remainingSeqs = [...buffered].filter((seq) => seq > lastContiguousSeq || live.has(seq)).sort((a, b) => a - b);
    const observedContiguousSeq = track.input.apply ? lastContiguousSeq : track.seq;
    return {
        observation: {
            status,
            trackKey: track.trackKey,
            seq: track.seq,
            expectedSeq: Math.min(Number.MAX_SAFE_INTEGER, observedContiguousSeq + 1),
            lastContiguousSeq: observedContiguousSeq,
            missingRanges: [],
            releasableSeqs,
            ...toPriorSeq(track)
        },
        nextSnapshot: track.input.apply
            ? { lastContiguousSeq, bufferedSeqs: remainingSeqs, updatedAtMs: track.input.nowMs }
            : track.snapshot
    };
}

/**
 * The buffered copy that follows `lastContiguousSeq`: its next sequence, or a copy whose own prior it is. At the WS
 * server a copy's prior is the WS send it follows, so only the lowest live copy above the position is released, once
 * the position reaches that send: the sequences between went over RTC, and a live copy is never passed.
 */
function resolveReleasableSeq(
    track: ALOrderingTrackInput,
    buffered: ReadonlySet<number>,
    lastContiguousSeq: number
): number | undefined {
    if (lastContiguousSeq < Number.MAX_SAFE_INTEGER && buffered.has(lastContiguousSeq + 1)) {
        return lastContiguousSeq + 1;
    }
    const { bufferedPriorSeqs } = track.input;
    if (track.input.observer === 'every-track') {
        const lowest = Math.min(
            ...track.input.liveBufferedSeqs.filter((seq) => seq > lastContiguousSeq && buffered.has(seq))
        );
        const priorSeq = bufferedPriorSeqs[lowest];
        return priorSeq !== undefined && priorSeq <= lastContiguousSeq ? lowest : undefined;
    }
    let releasable: number | undefined;
    for (const seq of buffered) {
        if (bufferedPriorSeqs[seq] === lastContiguousSeq && (releasable === undefined || seq < releasable)) {
            releasable = seq;
        }
    }
    return releasable;
}

function computeGapOrdering(track: ALOrderingTrackInput, missing: ALOrderingMissingSpan): ALOrderingAcceptance {
    if ((track.snapshot?.bufferedSeqs.length ?? 0) >= AL_MESSAGE_RESOURCE_LIMITS.bufferedMessages) {
        return toOrderingNoop(track, 'resync-required');
    }
    const buffered = new Set(track.snapshot?.bufferedSeqs ?? []);
    return {
        observation: {
            status: 'gap',
            trackKey: track.trackKey,
            seq: track.seq,
            expectedSeq: track.expectedSeq,
            lastContiguousSeq: track.snapshot?.lastContiguousSeq ?? 0,
            missingRanges: computeALOrderingMissingRanges(missing.from, missing.through + 1, buffered),
            releasableSeqs: [],
            ...toPriorSeq(track)
        },
        nextSnapshot: track.input.apply
            ? {
                lastContiguousSeq: track.snapshot?.lastContiguousSeq ?? 0,
                bufferedSeqs: [...buffered, track.seq].sort((a, b) => a - b),
                updatedAtMs: track.input.nowMs
            }
            : track.snapshot
    };
}

/** A witness delivers nothing: its position moves to the copy, and a buffered copy at or below it is let go. */
function computeWitnessedOrdering(track: ALOrderingTrackInput): ALOrderingAcceptance {
    const lastContiguousSeq = Math.max(track.snapshot?.lastContiguousSeq ?? 0, track.seq);
    const bufferedSeqs = (track.snapshot?.bufferedSeqs ?? []).filter((seq) => seq > lastContiguousSeq);
    return {
        observation: {
            status: 'witnessed',
            trackKey: track.trackKey,
            seq: track.seq,
            expectedSeq: Math.min(Number.MAX_SAFE_INTEGER, lastContiguousSeq + 1),
            lastContiguousSeq,
            missingRanges: [],
            releasableSeqs: [],
            ...toPriorSeq(track)
        },
        nextSnapshot: track.input.apply
            ? { lastContiguousSeq, bufferedSeqs, updatedAtMs: track.input.nowMs }
            : track.snapshot
    };
}

/** Each run of sequences in `[expectedSeq, endSeq)` that the buffer lacks becomes one inclusive range. */
export function computeALOrderingMissingRanges(
    expectedSeq: number,
    endSeq: number,
    buffered: ReadonlySet<number>
): readonly ALSeqRange[] {
    const missingRanges: ALSeqRange[] = [];
    let candidate = expectedSeq;
    while (candidate < endSeq) {
        if (buffered.has(candidate)) {
            candidate += 1;
            continue;
        }
        const from = candidate;
        while (candidate < endSeq && !buffered.has(candidate)) {
            candidate += 1;
        }
        missingRanges.push({ from, to: candidate - 1 });
    }
    return missingRanges;
}

function toPriorSeq(track: ALOrderingTrackInput): Pick<ALOrderingObservation, 'priorSeq'> {
    return track.priorSeq === undefined ? {} : { priorSeq: track.priorSeq };
}

function toOrderingNoop(
    track: ALOrderingTrackInput,
    status: 'duplicate' | 'stale' | 'resync-required'
): ALOrderingAcceptance {
    return {
        observation: {
            status,
            trackKey: track.trackKey,
            seq: track.seq,
            expectedSeq: track.expectedSeq,
            lastContiguousSeq: track.snapshot?.lastContiguousSeq ?? 0,
            missingRanges: [],
            releasableSeqs: [],
            ...toPriorSeq(track)
        }
    };
}
