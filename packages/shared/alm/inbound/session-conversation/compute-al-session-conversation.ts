import type { ALDeliveryCarrier } from '../../../al-contracts/al-control-value-codec.ts';
import {
    AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER,
    AL_MESSAGE_RESOURCE_LIMITS
} from '../../../al-contracts/al-message-resource-limits.ts';
import type { ALSeqRange } from '../../../al-contracts/al-runtime.ts';
import { computeALSeqRangeDifference, computeALSeqRangeUnion } from '../../../al-contracts/al-seq-range.ts';
import { isALOrderingInformativePrior } from '../admission/is-al-ordering-track-start-owed.ts';
import type { ALInboundMessageReference } from '../al-inbound-canonical-message.ts';
import type { ALInboundOrderingSkipReason } from './al-inbound-ordering-skip.ts';
import type {
    ALSessionArrived,
    ALSessionConversation,
    ALSessionConversationName,
    ALSessionGap,
    ALSessionGapAsk,
    ALSessionNotice
} from './al-session-conversation.ts';

/**
 * A copy as its conversation's rule reads it: its sequence, the prior its record names for this session, when its
 * message expires, and its carrier, which a notice its arrival causes names.
 */
export interface ALSessionArrival {
    readonly seq: number;
    /** `undefined` where no record names one. */
    readonly priorSeq: number | undefined;
    readonly expiresAtMs: number;
    readonly carrier: ALDeliveryCarrier;
    readonly message: ALInboundMessageReference;
    /** Whether the admission stores the copy for delivery: only a stored copy can expire before it. */
    readonly stored: boolean;
}

export interface ComputeALSessionArrivalInput {
    /** The live record of the copy's conversation; `undefined` where the session holds none. */
    readonly conversation: ALSessionConversation | undefined;
    /** The conversation the copy names, which a record the arrival opens takes. */
    readonly name: ALSessionConversationName;
    readonly copy: ALSessionArrival;
    /** How far the track's deliveries completed: an arrived copy at or below it is delivered. */
    readonly completedThrough: number;
    /** Whether the copy owes this session the conversation's start (`isALOrderingTrackStartOwed`); read without a record. */
    readonly startOwed: boolean;
    /**
     * Each copy whose slot is still live, held or released, by its sequence, and the sequence its delivery waits on
     * (`computeALInboundWaitedSeq`). An arrived sequence absent here has no slot: it was delivered, it expired, or a
     * newer message of its key replaced it.
     */
    readonly liveHeldWaitedSeqs: Readonly<Record<number, number>>;
    readonly nowMs: number;
}

/** What an arrival does to its conversation: refused, or the record after it, the copies it releases and what it asks. */
export type ALSessionArrivalStep =
    | Readonly<{ status: 'resync-required'; }>
    | Readonly<{
        status: 'entered' | 'in-order' | 'omitted' | 'gap';
        /** The record after the arrival, with the gaps it kept; those it opened are `openedGaps`. */
        next: ALSessionConversation;
        /** The gaps the arrival opened, lowest first: the admission that commits the record gives them their terms. */
        openedGaps: readonly ALSeqRange[];
        /** The live held copies the position passed, lowest first. */
        releasableSeqs: readonly number[];
        /** The gaps below a copy that is held, which its gap request asks for; none for a copy delivered now. */
        missingRanges: readonly ALSeqRange[];
    }>;

const RESYNC_REQUIRED: ALSessionArrivalStep = { status: 'resync-required' };

/**
 * A session's arrival rule. Every open gap loses what lies after the copy's prior up to the copy: the copy is here, and
 * the rest was sent only to others. A gap an arrival splits keeps its terms in both parts. What lies between the
 * highest sequence known below the copy and its prior, and no open gap covers, opens a gap. The prior is the record's
 * where it names sends above the position (`isALOrderingInformativePrior`), else the sequence before the copy. With no
 * record held, a recorded copy that owes no start is entered at, and the conversation is told it starts there; any
 * other first copy opens its gap from 1.
 *
 * The position is then the highest known sequence below the lowest gap. The live held copies it passes are released,
 * but for those a delivered copy's prior steps over: they contradict its record, which says they were sent to others,
 * and are let go. An arrived copy it passes whose slot is gone is told why, in its place (`toALSessionSettled`).
 */
export function computeALSessionArrival(input: ComputeALSessionArrivalInput): ALSessionArrivalStep {
    const { conversation, copy, nowMs } = input;
    const arrived: readonly ALSessionArrived[] = copy.stored
        ? [{ seq: copy.seq, expiresAtMs: copy.expiresAtMs, message: copy.message }]
        : [];
    if (conversation === undefined && copy.priorSeq !== undefined && !input.startOwed) {
        return {
            status: 'entered',
            next: {
                ...toALSessionNewConversation(input.name, nowMs),
                lastContiguousSeq: copy.seq,
                arrived,
                notices: copy.seq > 1 ? [toNotice({ from: 1, to: copy.seq - 1 }, 'started-here', copy)] : []
            },
            openedGaps: [],
            releasableSeqs: [],
            missingRanges: []
        };
    }
    const before = conversation ?? toALSessionNewConversation(input.name, nowMs);
    const prior = { priorSeq: copy.priorSeq, lastContiguousSeq: before.lastContiguousSeq, seq: copy.seq };
    const priorSeq = isALOrderingInformativePrior(prior) ? prior.priorSeq : copy.seq - 1;
    if (priorSeq - before.lastContiguousSeq > AL_MESSAGE_RESOURCE_LIMITS.repairWindow) {
        return RESYNC_REQUIRED;
    }
    const kept = before.gaps.flatMap((gap) =>
        computeALSeqRangeDifference([gap], { from: priorSeq + 1, to: copy.seq }).map((part) => ({ ...gap, ...part }))
    );
    const knownBelowSeq = Math.max(before.lastContiguousSeq, ...before.bufferedSeqs.filter((held) => held < copy.seq));
    const openedGaps = kept.reduce(
        (open, gap) => computeALSeqRangeDifference(open, gap),
        computeALSeqRangeUnion([], { from: knownBelowSeq + 1, to: priorSeq })
    );
    const ranges = [...kept, ...openedGaps].reduce(computeALSeqRangeUnion, []);
    const lowestGapFrom = ranges[0]?.from ?? Number.POSITIVE_INFINITY;
    const position = Math.max(
        ...[before.lastContiguousSeq, ...before.bufferedSeqs, copy.seq].filter((known) => known < lowestGapFrom)
    );
    const held = position < copy.seq;
    if (held && before.bufferedSeqs.length >= AL_MESSAGE_RESOURCE_LIMITS.bufferedMessages) {
        return RESYNC_REQUIRED;
    }
    const steppedOver = (heldSeq: number) => !held && priorSeq < heldSeq && heldSeq < copy.seq;
    return {
        status: held ? 'gap' : copy.seq === before.lastContiguousSeq + 1 ? 'in-order' : 'omitted',
        next: toALSessionSettled(before, {
            position,
            gaps: kept,
            heldSeq: held ? copy.seq : undefined,
            arrived: [...before.arrived, ...arrived],
            notices: before.notices,
            letGoSeqs: before.bufferedSeqs.filter(steppedOver),
            liveSeqs: [...Object.keys(input.liveHeldWaitedSeqs).map(Number), copy.seq],
            completedThrough: input.completedThrough,
            carrier: copy.carrier,
            nowMs
        }),
        openedGaps: openedGaps.filter((gap) => gap.from > position),
        releasableSeqs: before.bufferedSeqs.filter((heldSeq) =>
            heldSeq <= position && input.liveHeldWaitedSeqs[heldSeq] !== undefined && !steppedOver(heldSeq)
        ),
        missingRanges: held ? ranges.filter((gap) => gap.to < copy.seq) : []
    };
}

/** A record of a conversation the session holds nothing of yet: at position 0. */
function toALSessionNewConversation(name: ALSessionConversationName, nowMs: number): ALSessionConversation {
    return { ...name, lastContiguousSeq: 0, bufferedSeqs: [], updatedAtMs: nowMs, gaps: [], arrived: [], notices: [] };
}

export interface ComputeALSessionDueInput {
    readonly conversation: ALSessionConversation;
    /** As an arrival reads them (`ComputeALSessionArrivalInput.liveHeldWaitedSeqs`). */
    readonly liveHeldWaitedSeqs: Readonly<Record<number, number>>;
    /** How far the track's deliveries completed, as the look read its progress. */
    readonly completedThrough: number;
    /** The carrier of the lane that looks: only its own gaps ask. */
    readonly carrier: ALSessionGap['carrier'];
    /**
     * Whether the lowest live held copy may be delivered now: false while the app has no consumer for it or its plan
     * answers "try again" (its sender is not yet in the room). True with no live held copy.
     */
    readonly maySkip: boolean;
    readonly nowMs: number;
}

/** One ask a look sends for a gap: the gap as the record held it, and the number of its request. */
export interface ALSessionDueAsk {
    readonly gap: ALSessionGap;
    /** The gap's own ask: a gap that allows no repair never asks. */
    readonly ask: ALSessionGapAsk;
    readonly requestNumber: number;
}

/** What a look at a due conversation does: the record after it, and what it releases, gives up and asks. */
export interface ALSessionDueStep {
    readonly next: ALSessionConversation;
    /** Whether the look changed the record; a look that changed nothing writes nothing. */
    readonly changed: boolean;
    /** The live held copies the position passed, lowest first. */
    readonly releasableSeqs: readonly number[];
    /** The gaps given up, lowest first. */
    readonly skippedRanges: readonly ALSeqRange[];
    readonly asks: readonly ALSessionDueAsk[];
    /** When this lane looks again (`computeALSessionLookAtMs`); `undefined` with no gap and no passed stored copy left. */
    readonly nextLookAtMs: number | undefined;
    /** The lowest gap's give-up passed and it may not be skipped: the next look waits `AL_SESSION_BLOCKED_LOOK_DELAY_MS`. */
    readonly blocked: boolean;
}

/** How long a look that may not skip waits before it looks again. */
export const AL_SESSION_BLOCKED_LOOK_DELAY_MS = 1_000;

/**
 * A session's due rule, at a look. While the lowest gap's give-up has passed and the session may skip, the gap is given
 * up, and the position passes everything below the next open gap: what was sent to others, the held copies, live or
 * expired, and the gaps given up. The live copies it passes are released, as the bounded hold at the WS server releases
 * its run. Each gap left of this lane's carrier whose ask times passed, and whose give-up did not, asks once, however
 * many of its times passed, and those times are spent. A lowest gap past its give-up that may not be skipped asks
 * nothing, spends nothing and is looked at again after `AL_SESSION_BLOCKED_LOOK_DELAY_MS`.
 */
export function computeALSessionDue(input: ComputeALSessionDueInput): ALSessionDueStep {
    const { conversation, nowMs, carrier } = input;
    let open = conversation.gaps;
    const skipped: ALSessionGap[] = [];
    while (input.maySkip && open[0] !== undefined && toGiveUpAtMs(open[0]) <= nowMs) {
        skipped.push(open[0]);
        open = open.slice(1);
    }
    const blocked = open[0] !== undefined && toGiveUpAtMs(open[0]) <= nowMs;
    const position = skipped.length === 0
        ? conversation.lastContiguousSeq
        : computePassedPosition(conversation, skipped, open[0]);
    const asks = open.flatMap((gap) => toDueAsk(gap, carrier, nowMs));
    const gaps = open.map((gap) => asks.find((ask) => ask.gap === gap) === undefined ? gap : toAskedGap(gap, nowMs));
    const settled = toALSessionSettled(conversation, {
        position,
        gaps,
        heldSeq: undefined,
        arrived: conversation.arrived,
        notices: [...conversation.notices, ...toSkipNotices(conversation, skipped)],
        letGoSeqs: [],
        liveSeqs: Object.keys(input.liveHeldWaitedSeqs).map(Number),
        completedThrough: input.completedThrough,
        carrier,
        nowMs
    });
    const forgotExpired = conversation.arrived.some((each) =>
        each.expiresAtMs <= nowMs && !settled.arrived.includes(each)
    );
    const changed = asks.length > 0 || settled.notices.length > conversation.notices.length || forgotExpired;
    const next = changed ? settled : { ...settled, updatedAtMs: conversation.updatedAtMs };
    return {
        next,
        changed,
        releasableSeqs: conversation.bufferedSeqs.filter((heldSeq) =>
            heldSeq <= position && input.liveHeldWaitedSeqs[heldSeq] !== undefined
        ),
        skippedRanges: skipped.map((gap) => ({ from: gap.from, to: gap.to })),
        asks,
        nextLookAtMs: blocked
            ? nowMs + AL_SESSION_BLOCKED_LOOK_DELAY_MS
            : computeALSessionLookAtMs(next, carrier, nowMs),
        blocked
    };
}

/**
 * What a skip tells: a record that passed nothing yet starts the conversation at the first copy above its lowest gap,
 * which it tells once, from 1, whatever it held of the sequences below; every other gap given up is told as such. A
 * notice it already holds is of a held copy above that gap, so it tells no start.
 */
function toSkipNotices(
    conversation: ALSessionConversation,
    skipped: readonly ALSessionGap[]
): readonly ALSessionNotice[] {
    const [lowest, ...higher] = skipped;
    if (lowest === undefined) {
        return [];
    }
    if (conversation.lastContiguousSeq > 0) {
        return skipped.map((gap) => toNotice(gap, 'gave-up', gap));
    }
    const startSeq = Math.min(...conversation.bufferedSeqs.filter((heldSeq) => heldSeq > lowest.to));
    return [
        toNotice({ from: 1, to: startSeq - 1 }, 'started-here', lowest),
        ...higher.map((gap) => toNotice(gap, 'gave-up', gap))
    ];
}

/** Everything below the lowest gap still open; with none, the highest sequence held or given up. */
function computePassedPosition(
    conversation: ALSessionConversation,
    skippedRanges: readonly ALSeqRange[],
    lowestOpen: ALSessionGap | undefined
): number {
    return lowestOpen === undefined
        ? Math.max(
            conversation.lastContiguousSeq,
            ...conversation.bufferedSeqs,
            ...skippedRanges.map((range) => range.to)
        )
        : lowestOpen.from - 1;
}

/**
 * When a lane of `carrier` must next look at a conversation: the lowest gap at its next ask, of this carrier, or else
 * at its give-up, since only the lowest gap may be skipped; every other gap only at its next ask of this carrier while
 * its give-up has not passed; and a stored copy the position passed when its message expires, which may leave it
 * neither delivered nor told. `undefined` for none.
 */
export function computeALSessionLookAtMs(
    conversation: ALSessionConversation,
    carrier: ALSessionGap['carrier'],
    nowMs: number
): number | undefined {
    const [lowest, ...higher] = conversation.gaps;
    const expiresAtMs = conversation.arrived.flatMap((each) =>
        each.seq <= conversation.lastContiguousSeq ? [Math.max(each.expiresAtMs, nowMs + 1)] : []
    );
    if (lowest === undefined) {
        return expiresAtMs.length === 0 ? undefined : Math.min(...expiresAtMs);
    }
    const asksAtMs = higher.flatMap((gap) =>
        asksOver(gap, carrier) && toGiveUpAtMs(gap) > nowMs ? [gap.dueAtMs[0]!] : []
    );
    return Math.min(asksOver(lowest, carrier) ? lowest.dueAtMs[0]! : toGiveUpAtMs(lowest), ...asksAtMs, ...expiresAtMs);
}

/** Whether a lane of `carrier` asks for `gap`: the gap is its own, allows a repair and has an ask time left. */
function asksOver(
    gap: ALSessionGap,
    carrier: ALSessionGap['carrier']
): gap is ALSessionGap & Readonly<{ ask: ALSessionGapAsk; }> {
    return gap.carrier === carrier && gap.ask !== null && gap.dueAtMs.length > 1;
}

function toGiveUpAtMs(gap: ALSessionGap): number {
    return gap.dueAtMs[gap.dueAtMs.length - 1]!;
}

/** The ask a look sends for `gap`, numbered by the last of its ask times that passed; none while none passed. */
function toDueAsk(gap: ALSessionGap, carrier: ALSessionGap['carrier'], nowMs: number): readonly ALSessionDueAsk[] {
    const passed = gap.dueAtMs.slice(0, -1).filter((atMs) => atMs <= nowMs).length;
    if (!asksOver(gap, carrier) || toGiveUpAtMs(gap) <= nowMs || passed === 0) {
        return [];
    }
    const spent = AL_MESSAGE_RESOURCE_LIMITS.gapRenewalIntervalsMs.length - gap.dueAtMs.length;
    return [{ gap, ask: gap.ask, requestNumber: AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER + spent + passed - 1 }];
}

function toAskedGap(gap: ALSessionGap, nowMs: number): ALSessionGap {
    const passed = gap.dueAtMs.slice(0, -1).filter((atMs) => atMs <= nowMs).length;
    return { ...gap, dueAtMs: gap.dueAtMs.slice(passed) };
}

interface SettledConversationInput {
    readonly position: number;
    /** Every gap kept, including any the position passed. */
    readonly gaps: readonly ALSessionGap[];
    /** The copy held now, if any. */
    readonly heldSeq: number | undefined;
    /** Every copy stored and not yet known delivered, the arriving one too. */
    readonly arrived: readonly ALSessionArrived[];
    /** The notices kept and those the step adds, in any order. */
    readonly notices: readonly ALSessionNotice[];
    /** The held copies a delivered copy's record says were sent to others: neither delivered nor told. */
    readonly letGoSeqs: readonly number[];
    /** The copies whose slot is live. */
    readonly liveSeqs: readonly number[];
    readonly completedThrough: number;
    /** The carrier of the arriving copy or of the lane that looks, which a notice the step stores names. */
    readonly carrier: ALDeliveryCarrier;
    readonly nowMs: number;
}

/**
 * The record at `position`. A stored copy the position passed whose slot is gone, which no delivery completed, nothing
 * told and no record let go, is told in its place: expired once its lifetime ended, else lost, the page's retention of
 * it having ended first. A copy the progress reached is no longer listed.
 */
export function toALSessionSettled(
    before: ALSessionConversation,
    input: SettledConversationInput
): ALSessionConversation {
    const { position } = input;
    const live = new Set(input.liveSeqs);
    const told = (seq: number) => input.notices.some((notice) => notice.fromSeq <= seq && seq <= notice.throughSeq);
    const owed = input.arrived.filter((each) =>
        each.seq > input.completedThrough && !input.letGoSeqs.includes(each.seq)
    );
    const expired = owed.filter((each) => each.seq <= position && !live.has(each.seq) && !told(each.seq));
    return {
        ...before,
        lastContiguousSeq: position,
        bufferedSeqs: [...before.bufferedSeqs, ...(input.heldSeq === undefined ? [] : [input.heldSeq])]
            .filter((heldSeq) => heldSeq > position)
            .sort((left, right) => left - right),
        updatedAtMs: input.nowMs,
        gaps: input.gaps.filter((gap) => gap.from > position),
        arrived: owed.filter((each) => !expired.includes(each) && !told(each.seq)),
        notices: [
            ...input.notices,
            ...expired.map((each) =>
                toNotice(
                    { from: each.seq, to: each.seq },
                    each.expiresAtMs <= input.nowMs ? 'held-message-expired' : 'held-message-lost',
                    {
                        carrier: input.carrier,
                        message: each.message
                    }
                )
            )
        ].sort((left, right) => left.fromSeq - right.fromSeq)
    };
}

/** Stored copies the page will not deliver, and why: a newer copy of their key replaced them, or it refused them. */
export interface ALSessionDropped {
    readonly dropped: readonly Readonly<{ seq: number; message: ALInboundMessageReference; }>[];
    readonly reason: Extract<ALInboundOrderingSkipReason, `held-message-${string}`>;
    readonly carrier: ALDeliveryCarrier;
}

/**
 * The record after the page dropped stored copies: an arriving copy replaced held ones, whose slots it deletes, or the
 * page refused one at its delivery, whose completion deletes its slot. Each is no longer owed, and is told in its place.
 */
export function toALSessionDropped(
    conversation: ALSessionConversation,
    input: ALSessionDropped
): ALSessionConversation {
    const seqs = new Set(input.dropped.map((each) => each.seq));
    return {
        ...conversation,
        arrived: conversation.arrived.filter((each) => !seqs.has(each.seq)),
        notices: [
            ...conversation.notices,
            ...input.dropped.map((each) =>
                toNotice({ from: each.seq, to: each.seq }, input.reason, {
                    carrier: input.carrier,
                    message: each.message
                })
            )
        ].sort((left, right) => left.fromSeq - right.fromSeq)
    };
}

/** A notice of `range` for `reason`, untold, named by the carrier and copy of the step that stores it. */
export function toNotice(
    range: ALSeqRange,
    reason: ALInboundOrderingSkipReason,
    cause: Readonly<{ carrier: ALDeliveryCarrier; message: ALInboundMessageReference; }>
): ALSessionNotice {
    return {
        fromSeq: range.from,
        throughSeq: range.to,
        reason,
        carrier: cause.carrier,
        message: cause.message,
        telling: null
    };
}
