import type { ALMessage } from '../al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '../al-contracts/al-control-value-codec.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../al-contracts/al-message-resource-limits.ts';
import type {
    ALOrderingObservation,
    ALOrderingObserverRole,
    ALOrderingTrackSnapshot,
    ALSeqRange
} from '../al-contracts/al-runtime.ts';
import { toALOrderingTrackKey } from '../al-contracts/al-runtime.ts';
import { isALOrderingTrackStartOwed } from './inbound/admission/is-al-ordering-track-start-owed.ts';
import {
    computeALOrderingMissingSpan,
    resolveALOrderingObserverPriorSeq,
    type ALOrderingMissingSpan,
    type ALOrderingObserver
} from './inbound/admission/resolve-al-ordering-observer-role.ts';
import {
    isALSessionConversation,
    type ALSessionBrokenConversation,
    type ALSessionConversationName
} from './inbound/session-conversation/al-session-conversation.ts';
import { computeALSessionArrival } from './inbound/session-conversation/compute-al-session-conversation.ts';
import { isALOrderingRecordLive } from './inbound/session-conversation/is-al-ordering-record-live.ts';
import {
    toALSessionOrderingAcceptance,
    toALSessionWitnessAcceptance
} from './inbound/session-conversation/to-al-session-ordering-acceptance.ts';

export interface ComputeALOrderingObservationInput {
    /** The track as the observer reads it (`toALObservedOrderingSnapshot`): at a session, its conversation's record. */
    readonly snapshot: ALOrderingTrackSnapshot | undefined;
    readonly msg: ALMessage;
    readonly nowMs: number;
    readonly trackTtlMs: number;
    readonly apply: boolean;
    readonly role: ALOrderingObserverRole;
    /** Which tracks the runtime observes: the WS server, observing every track, reads a WS-leg copy's carrier prior. */
    readonly observer: ALOrderingObserver;
    readonly selfPeerId: string;
    /**
     * The positions each buffered copy is released at besides its next sequence's, by its sequence, at the WS server
     * also any position past them: its own prior for this receiver, the one a rewrite past deleted slots set, and each
     * deleted sequence that rewrite walked past (`toALInboundBufferedPriorSeqs`). A session's copy with none is absent;
     * at the WS server every stored copy has an entry, so the entries name the copies still stored.
     */
    readonly bufferedPriorSeqs: Readonly<Record<number, readonly number[]>>;
    /**
     * At a session, each buffered copy whose slot is live, by its sequence, and the sequence its delivery waits on
     * (`computeALSessionArrival`); the WS server reads none.
     */
    readonly liveHeldWaitedSeqs: Readonly<Record<number, number>>;
    /** At a session, what its record keeps of the copy and its track; `undefined` at the WS server, which keeps no record. */
    readonly sessionCopy: ALSessionCopyFacts | undefined;
    /** Whether the store evicted this track's snapshot at its cap: a position it forgot, not one it never held. */
    readonly evictedTrack: boolean;
    /** Whether the copy's plan supersedes by latest-wins: a predecessor it replaced was never owed to anyone. */
    readonly latestWins: boolean;
    /** Whether the copy's plan repairs gaps: one that repairs none plans no gap NACK, so it can never ask for a start. */
    readonly repairsGaps: boolean;
}

/** What a session's record keeps of an arriving copy and its track (`ComputeALSessionArrivalInput`). */
export interface ALSessionCopyFacts {
    readonly completedThrough: number;
    /** The broken record the track holds in place of a conversation (`ALInboundPlannerSnapshot.orderingBroken`). */
    readonly broken: ALSessionBrokenConversation | null;
    /** Whether the admission stores the copy for delivery. */
    readonly stored: boolean;
    readonly expiresAtMs: number;
    readonly carrier: ALDeliveryCarrier;
}

export interface ALOrderingAcceptance {
    readonly observation: ALOrderingObservation;
    readonly nextSnapshot?: ALOrderingTrackSnapshot;
    /**
     * At a session, the gaps the taken arrival opened, which `nextSnapshot` does not list yet: the admission that commits
     * it gives them their terms (`toALSessionArmedConversation`). Absent at the WS server, which keeps no gaps.
     */
    readonly openedGaps?: readonly ALSeqRange[];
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
 * record's prior. A session takes each later copy by its conversation's arrival rule (`computeALSessionArrival`). The
 * WS server delivers a copy whose prior is its own position (`omitted`), and asks for a gap that ends at a prior ahead
 * of it. A prior behind its position, or `0` on a track it holds, says nothing it does not know, so today's rule from
 * its own position applies, as it does to a copy no authority recorded.
 */
export function computeALOrderingObservation(input: ComputeALOrderingObservationInput): ALOrderingAcceptance {
    const track = toOrderingTrack(input);
    if (track === undefined) {
        return UNTRACKED;
    }
    const { seq, snapshot } = track;
    if (input.role === 'witness') {
        return toALSessionWitnessAcceptance(
            { ...track, apply: input.apply, broken: input.sessionCopy!.broken },
            toALSessionConversationName(input.msg),
            input.nowMs
        );
    }
    // Inspect lengths and numeric distance before allocating a set or enumerating a repair gap.
    if ((snapshot?.bufferedSeqs.length ?? 0) > AL_MESSAGE_RESOURCE_LIMITS.bufferedMessages) {
        return toOrderingNoop(track, 'resync-required');
    }
    if (
        input.observer === 'every-track' && track.priorSeq !== undefined && snapshot === undefined &&
        !isALOrderingTrackStartOwed(input)
    ) {
        return computeContiguousOrdering(track, 'entered');
    }
    const position = snapshot ?? input.sessionCopy?.broken;
    if (position && seq <= position.lastContiguousSeq) {
        return toOrderingNoop(track, seq === position.lastContiguousSeq ? 'duplicate' : 'stale');
    }
    if (snapshot?.bufferedSeqs.includes(seq)) {
        return toOrderingNoop(track, 'duplicate');
    }
    return input.observer === 'addressed' ? computeSessionOrdering(track) : computeTrackedOrdering(track);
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
    const snapshot = isALOrderingRecordLive(input.snapshot, input.trackTtlMs, input.nowMs)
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
            lastContiguousSeq: snapshot?.lastContiguousSeq ?? 0
        })
    };
}

/** The conversation a tracked copy names, as its app knows it. */
function toALSessionConversationName(msg: ALMessage): ALSessionConversationName {
    return { orderingKey: msg.ordering!.orderingKey!, senderId: msg.id.senderId, epoch: msg.ordering!.epoch ?? 0 };
}

/** A session's copy above its position, taken by its conversation's arrival rule. */
function computeSessionOrdering(track: ALOrderingTrackInput): ALOrderingAcceptance {
    const { input } = track;
    const facts = input.sessionCopy!;
    const { msg } = input;
    const step = computeALSessionArrival({
        conversation: isALSessionConversation(track.snapshot) ? track.snapshot : undefined,
        name: toALSessionConversationName(msg),
        copy: {
            seq: track.seq,
            priorSeq: track.priorSeq,
            expiresAtMs: facts.expiresAtMs,
            carrier: facts.carrier,
            message: { senderId: msg.id.senderId, msgId: msg.id.msgId },
            stored: facts.stored
        },
        completedThrough: facts.completedThrough,
        startOwed: isALOrderingTrackStartOwed(input),
        broken: facts.broken,
        liveHeldWaitedSeqs: input.liveHeldWaitedSeqs,
        nowMs: input.nowMs
    });
    return toALSessionOrderingAcceptance({ ...track, apply: input.apply }, step);
}

/** The WS server's copy above its position: in order, an omission, or a gap ending at the carrier's prior. */
function computeTrackedOrdering(track: ALOrderingTrackInput): ALOrderingAcceptance {
    const lastContiguousSeq = track.snapshot?.lastContiguousSeq ?? 0;
    const missing = computeALOrderingMissingSpan({
        msg: track.input.msg,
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

function computeContiguousOrdering(
    track: ALOrderingTrackInput,
    status: 'in-order' | 'entered' | 'omitted'
): ALOrderingAcceptance {
    const buffered = new Set(track.snapshot?.bufferedSeqs ?? []);
    // The WS server admits the copy past a stored copy between its position and the copy only after releasing that one.
    const releasableSeqs = track.input.observer === 'every-track'
        ? toStoredSeqs(buffered, track.input).filter((seq) => seq < track.seq)
        : [];
    releasableSeqs.forEach((seq) => buffered.delete(seq));
    let lastContiguousSeq = track.seq;
    let released = resolveReleasableSeq(buffered, lastContiguousSeq, track.input);
    while (released !== undefined) {
        lastContiguousSeq = released;
        buffered.delete(released);
        releasableSeqs.push(released);
        released = resolveReleasableSeq(buffered, lastContiguousSeq, track.input);
    }
    const observedContiguousSeq = track.input.apply ? lastContiguousSeq : track.seq;
    // A copy admitted or released through a prior below the sequence just under it steps over the buffered sequences
    // between, which nothing releases now. On a consistent record none has a stored slot: a newer message of its key
    // deleted it, or it expired; the WS server has released each stored copy there first. At a session, a record that
    // contradicts itself can leave stored copies there too, several in one step: letting them go loses each such copy,
    // where keeping one below the position writes a snapshot the next read refuses, stopping every later admission on
    // the track.
    const remainingSeqs = [...buffered].filter((seq) => seq > lastContiguousSeq).sort((a, b) => a - b);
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
 * The buffered copy that follows `lastContiguousSeq`: its next sequence, or the lowest copy above it released there. A
 * session releases a copy at a prior it names exactly. The WS server releases one at any position at or past one of its
 * priors, as it reads an arriving copy's carrier prior and a buffered copy in its missing span
 * (`computeALOrderingMissingSpan`), and releases first each stored copy below it, lowest first: that copy's carrier prior
 * is the origin's word that it awaited no WS send between its prior and it, so a stored copy between waits on nothing
 * that will come; a word the origin's capped walk gets wrong passes a send it still awaits (D1106). An arriving copy and
 * the bounded hold's entry pass stored copies by the same rule.
 */
function resolveReleasableSeq(
    buffered: ReadonlySet<number>,
    lastContiguousSeq: number,
    input: Pick<ComputeALOrderingObservationInput, 'observer' | 'bufferedPriorSeqs'>
): number | undefined {
    if (lastContiguousSeq < Number.MAX_SAFE_INTEGER && buffered.has(lastContiguousSeq + 1)) {
        return lastContiguousSeq + 1;
    }
    const { observer, bufferedPriorSeqs } = input;
    const isReleasedAt = observer === 'every-track'
        ? (priorSeq: number) => priorSeq <= lastContiguousSeq
        : (priorSeq: number) => priorSeq === lastContiguousSeq;
    const releasableSeqs = [...buffered].filter((seq) => bufferedPriorSeqs[seq]?.some(isReleasedAt) === true);
    if (releasableSeqs.length === 0) {
        return undefined;
    }
    return observer === 'every-track' ? toStoredSeqs(buffered, input)[0] : Math.min(...releasableSeqs);
}

/**
 * The WS server's stored copies still buffered, lowest first: each is above the position, as its snapshot holds them
 * and as each release deletes the copies it passes. Every stored copy has an entry in the offered positions there, so a
 * buffered sequence without one has no stored slot: a newer message of its key deleted it, or it expired.
 */
function toStoredSeqs(
    buffered: ReadonlySet<number>,
    input: Pick<ComputeALOrderingObservationInput, 'bufferedPriorSeqs'>
): number[] {
    return [...buffered].filter((seq) => input.bufferedPriorSeqs[seq] !== undefined).sort((a, b) => a - b);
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
