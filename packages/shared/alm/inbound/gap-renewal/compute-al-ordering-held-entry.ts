import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALOrderingObservation, ALOrderingTrackSnapshot, ALSeqRange } from '../../../al-contracts/al-runtime.ts';
import { isALOrderingSnapshotLive } from '../../../al-contracts/al-runtime.ts';
import { computeALOrderingEntry } from '../../compute-al-ordering-observation.ts';
import {
    isALOrderingTrackStartOwed,
    type ALOrderingTrackStartInput
} from '../admission/is-al-ordering-track-start-owed.ts';
import {
    resolveALOrderingObserverPriorSeq,
    type ALOrderingObserver
} from '../admission/resolve-al-ordering-observer-role.ts';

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
    readonly live: readonly ALMessage[];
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
        /** The lowest live copy, which the track enters at. */
        msg: ALMessage;
        observation: ALOrderingObservation;
        nextSnapshot: ALOrderingTrackSnapshot;
        /** Each released copy reached past expired ones, by its sequence: the released copy it now follows. */
        passedPriorSeqs: Readonly<Record<number, number>>;
        /** The run's last copy, by its sequence, where expired copies follow it: the sequence its completion reaches. */
        completesThrough: Readonly<Record<number, number>>;
    }>
    | Readonly<{ kind: 'passed'; trackKey: string; nextSnapshot: ALOrderingTrackSnapshot; }>;

/**
 * Whether a gap timer holds a track's start: a range that a copy owing the peer the start revealed. At a session that is
 * `1..p`, from the track's first sequence. At the WS server it is every range such a copy reveals, each a round of the
 * one start: the WS send its carrier prior names, the next one down a buffered copy names, or the sends from the position
 * where the walk down reaches a buffered copy whose prior went with its superseded slot (D1101). Only a track that has
 * delivered nothing holds a start, which the caller reads. The admission that arms the timer decides it once and the
 * timer carries it; that timer lives for the track's ordering TTL, whatever its copy's lifetime, so the hold always ends,
 * and it retains no message.
 */
export function isALOrderingHeldStartRange(input: ALOrderingHeldStartRangeInput): boolean {
    return (input.start.observer === 'every-track' || input.range.from === 1) &&
        isALOrderingTrackStartOwed(input.start);
}

/**
 * The bounded hold. When the start range's last renewal falls due unanswered on a track that has delivered nothing
 * (position `0`), the track passes every buffered sequence whose copy expired and enters at its lowest live copy,
 * releasing it and each live successor the run reaches across nothing but expired copies; with no live copy it passes
 * every buffered sequence and releases nothing, so its next copy follows in order. A copy below the new position that
 * arrives later is stale, as at any entry. `undefined`, keeping today's behaviour, for a track that delivered something
 * or a timer that holds no start. The track alone decides it: the admission that armed the timer decided the start was
 * owed, so the copy that revealed it need not be held any more.
 */
export function computeALOrderingHeldEntry(input: ComputeALOrderingHeldEntryInput): ALOrderingHeldEntry | undefined {
    const { trackKey } = input;
    const snapshot = isALOrderingSnapshotLive(input.snapshot, input.trackTtlMs, input.nowMs)
        ? input.snapshot
        : undefined;
    const passedSeq = snapshot?.bufferedSeqs.at(-1);
    if (!input.heldStart || snapshot?.lastContiguousSeq !== 0 || passedSeq === undefined) {
        return undefined;
    }
    const [lowest, ...successors] = input.live;
    if (lowest === undefined) {
        return {
            kind: 'passed',
            trackKey,
            nextSnapshot: { lastContiguousSeq: passedSeq, bufferedSeqs: [], updatedAtMs: input.nowMs }
        };
    }
    const liveSeqs = input.live.flatMap((copy) => copy.ordering?.seq ?? []);
    const passed = computePassedPriorSeqs(liveSeqs, snapshot.bufferedSeqs);
    // An owed start held only where the copy's plan repairs gaps, is not latest-wins and its track was not evicted.
    const { observation, nextSnapshot } = computeALOrderingEntry({
        msg: lowest,
        selfPeerId: input.selfPeerId,
        observer: input.observer,
        evictedTrack: false,
        latestWins: false,
        repairsGaps: true,
        snapshot: { ...snapshot, bufferedSeqs: successors.flatMap((copy) => copy.ordering?.seq ?? []) },
        nowMs: input.nowMs,
        trackTtlMs: input.trackTtlMs,
        bufferedPriorSeqs: { ...toBufferedPriorSeqs(input), ...passed },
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
        msg: lowest,
        observation: {
            ...observation,
            expectedSeq: lastContiguousSeq + 1,
            lastContiguousSeq,
            releasableSeqs: [observation.seq, ...observation.releasableSeqs]
        },
        nextSnapshot: { ...nextSnapshot, lastContiguousSeq },
        passedPriorSeqs: Object.fromEntries(
            Object.entries(passed).filter(([seq]) => observation.releasableSeqs.includes(Number(seq)))
        ),
        completesThrough: lastContiguousSeq > releasedThrough ? { [releasedThrough]: lastContiguousSeq } : {}
    };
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

/** Each live copy's own prior for this receiver, by its sequence, from the held position `0`; a copy may have none. */
function toBufferedPriorSeqs(
    input: Pick<ComputeALOrderingHeldEntryInput, 'live' | 'selfPeerId' | 'observer'>
): Readonly<Record<number, number>> {
    return Object.fromEntries(input.live.flatMap((copy) => {
        const seq = copy.ordering?.seq;
        const priorSeq = resolveALOrderingObserverPriorSeq({
            msg: copy,
            selfPeerId: input.selfPeerId,
            observer: input.observer,
            lastContiguousSeq: 0
        });
        return seq === undefined || priorSeq === undefined ? [] : [[seq, priorSeq]];
    }));
}

/** Each live copy whose every sequence back to the previous live copy is buffered and expired, by that copy's prior. */
function computePassedPriorSeqs(
    liveSeqs: readonly number[],
    bufferedSeqs: readonly number[]
): Readonly<Record<number, number>> {
    const buffered = new Set(bufferedSeqs);
    return Object.fromEntries(liveSeqs.flatMap((seq, index) => {
        const previous = liveSeqs[index - 1];
        const between = previous === undefined
            ? []
            : Array.from({ length: seq - previous - 1 }, (_, k) => previous + 1 + k);
        return between.length > 0 && between.every((missing) => buffered.has(missing)) ? [[seq, previous]] : [];
    }));
}
