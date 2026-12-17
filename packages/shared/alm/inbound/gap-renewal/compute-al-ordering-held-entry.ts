import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALOrderingObservation, ALOrderingTrackSnapshot, ALSeqRange } from '../../../al-contracts/al-runtime.ts';
import { isALOrderingSnapshotLive } from '../../../al-contracts/al-runtime.ts';
import { computeALOrderingEntry } from '../../compute-al-ordering-observation.ts';
import { toALInboundBufferedPriorSeqs, type ALInboundBufferedCopy } from '../admission/al-inbound-delivery-progress.ts';
import {
    isALOrderingTrackStartOwed,
    toALOrderingTrackStartSeq,
    type ALOrderingTrackStartInput
} from '../admission/is-al-ordering-track-start-owed.ts';
import type { ALOrderingObserver } from '../admission/resolve-al-ordering-observer-role.ts';
import { toALSessionConversation, toALSessionConversationAt } from '../session-conversation/al-session-conversation.ts';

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
 * Whether a gap timer holds a track's start: the range from the start's first sequence (`toALOrderingTrackStartSeq`)
 * that the first copy of a track revealed where it owed the peer the start: `1..p` at a session, the carrier prior's
 * one WS send at the WS server. The admission that arms the timer decides it once and the timer carries it; that timer lives
 * for the track's ordering TTL, whatever its copy's lifetime, so the hold always ends, and it retains no message.
 */
export function isALOrderingHeldStartRange(input: ALOrderingHeldStartRangeInput): boolean {
    return input.range.from === toALOrderingTrackStartSeq(input.start) && isALOrderingTrackStartOwed(input.start);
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
    // A session's conversation keeps the gaps the new position has not passed.
    const toNextSnapshot = (next: ALOrderingTrackSnapshot) =>
        input.observer === 'addressed' ? toALSessionConversationAt(toALSessionConversation(snapshot).gaps, next) : next;
    const [lowest, ...successors] = input.live;
    if (lowest === undefined) {
        return {
            kind: 'passed',
            trackKey,
            nextSnapshot: toNextSnapshot({ lastContiguousSeq: passedSeq, bufferedSeqs: [], updatedAtMs: input.nowMs })
        };
    }
    const liveSeqs = input.live.map((copy) => copy.seq);
    const passed = computePassedPriorSeqs(liveSeqs, snapshot.bufferedSeqs);
    const priorSeqs = toALInboundBufferedPriorSeqs({
        buffered: input.live,
        bufferedSeqs: snapshot.bufferedSeqs,
        selfPeerId: input.selfPeerId,
        observer: input.observer,
        lastContiguousSeq: snapshot.lastContiguousSeq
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
        // An entry takes no arrival, so the session's arrival rule and its live copies are not read.
        liveHeldWaitedSeqs: {},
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
        msg: lowest.msg,
        observation: {
            ...observation,
            expectedSeq: lastContiguousSeq + 1,
            lastContiguousSeq,
            releasableSeqs: [observation.seq, ...observation.releasableSeqs]
        },
        nextSnapshot: toNextSnapshot({ ...nextSnapshot, lastContiguousSeq }),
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
