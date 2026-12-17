import {
    AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER,
    AL_MESSAGE_RESOURCE_LIMITS
} from '../../../al-contracts/al-message-resource-limits.ts';
import type { ALSeqRange } from '../../../al-contracts/al-runtime.ts';
import { computeALSeqRangeDifference, computeALSeqRangeUnion } from '../../../al-contracts/al-seq-range.ts';
import { isALOrderingInformativePrior } from '../admission/is-al-ordering-track-start-owed.ts';
import type { ALSessionConversation, ALSessionGap, ALSessionGapAsk } from './al-session-conversation.ts';

/** A copy as its conversation's rule reads it: its sequence, and the prior its record names for this session. */
export interface ALSessionArrival {
    readonly seq: number;
    /** `undefined` where no record names one. */
    readonly priorSeq: number | undefined;
}

export interface ComputeALSessionArrivalInput {
    /** The live record of the copy's conversation; `undefined` where the session holds none. */
    readonly conversation: ALSessionConversation | undefined;
    readonly copy: ALSessionArrival;
    /** Whether the copy owes this session the conversation's start (`isALOrderingTrackStartOwed`); read without a record. */
    readonly startOwed: boolean;
    /**
     * Each held copy whose slot is still live, by its sequence, and the sequence its delivery waits on
     * (`computeALInboundWaitedSeq`). A held sequence absent here has no slot: it expired, or a newer message of its key
     * replaced it.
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
 * record held, a recorded copy that owes no start is entered at; any other first copy opens its gap from 1.
 *
 * The position is then settled (`computeSettledPosition`), and the live held copies it passes are released, but for
 * those a delivered copy's prior steps over: they contradict its record, which says they were sent to others, and are
 * let go.
 */
export function computeALSessionArrival(input: ComputeALSessionArrivalInput): ALSessionArrivalStep {
    const { conversation, copy, nowMs } = input;
    if (conversation === undefined && copy.priorSeq !== undefined && !input.startOwed) {
        return {
            status: 'entered',
            next: { lastContiguousSeq: copy.seq, bufferedSeqs: [], updatedAtMs: nowMs, gaps: [] },
            openedGaps: [],
            releasableSeqs: [],
            missingRanges: []
        };
    }
    const before = conversation ?? { lastContiguousSeq: 0, bufferedSeqs: [], updatedAtMs: nowMs, gaps: [] };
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
    const position = computeSettledPosition({
        before,
        knownSeqs: new Set([before.lastContiguousSeq, ...before.bufferedSeqs, copy.seq]),
        waitedSeqs: new Set([priorSeq, ...Object.values(input.liveHeldWaitedSeqs)]),
        lowestGapFrom: ranges[0]?.from,
        liveHeldWaitedSeqs: input.liveHeldWaitedSeqs
    });
    const held = position < copy.seq;
    if (held && before.bufferedSeqs.length >= AL_MESSAGE_RESOURCE_LIMITS.bufferedMessages) {
        return RESYNC_REQUIRED;
    }
    const steppedOver = (heldSeq: number) => !held && priorSeq < heldSeq && heldSeq < copy.seq;
    return {
        status: held ? 'gap' : copy.seq === before.lastContiguousSeq + 1 ? 'in-order' : 'omitted',
        next: toSettledConversation(before, { position, gaps: kept, heldSeq: held ? copy.seq : undefined, nowMs }),
        openedGaps: openedGaps.filter((gap) => gap.from > position),
        releasableSeqs: before.bufferedSeqs.filter((heldSeq) =>
            heldSeq <= position && input.liveHeldWaitedSeqs[heldSeq] !== undefined && !steppedOver(heldSeq)
        ),
        missingRanges: held ? ranges.filter((gap) => gap.to < copy.seq) : []
    };
}

export interface ComputeALSessionDueInput {
    readonly conversation: ALSessionConversation;
    /** As an arrival reads them (`ComputeALSessionArrivalInput.liveHeldWaitedSeqs`). */
    readonly liveHeldWaitedSeqs: Readonly<Record<number, number>>;
    /** The highest released copy at or below the position whose delivery is still owed; `undefined` for none. */
    readonly lastOwedSeq: number | undefined;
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
    /**
     * Each released copy whose delivery waits on a sequence the skip gave up or a held copy that expired, by its
     * sequence: what it waits on now, the released copy before it, or the position before the skip.
     */
    readonly passedPriorSeqs: Readonly<Record<number, number>>;
    /**
     * The last delivery owed below the position after the look, by its sequence, where the position passed more after
     * it: the sequence its completion reaches. That is the last copy released, or else the last owed before the look.
     */
    readonly completesThrough: Readonly<Record<number, number>>;
    /** The gaps given up, lowest first. */
    readonly skippedRanges: readonly ALSeqRange[];
    readonly asks: readonly ALSessionDueAsk[];
    /** When this lane looks again; `undefined` with no gap left it looks at. */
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
    const skippedRanges: ALSeqRange[] = [];
    while (input.maySkip && open[0] !== undefined && toGiveUpAtMs(open[0]) <= nowMs) {
        skippedRanges.push({ from: open[0].from, to: open[0].to });
        open = open.slice(1);
    }
    const blocked = open[0] !== undefined && toGiveUpAtMs(open[0]) <= nowMs;
    const position = skippedRanges.length === 0
        ? conversation.lastContiguousSeq
        : computePassedPosition(conversation, skippedRanges, open[0]);
    const asks = open.flatMap((gap) => toDueAsk(gap, carrier, nowMs));
    const gaps = open.map((gap) => asks.find((ask) => ask.gap === gap) === undefined ? gap : toAskedGap(gap, nowMs));
    const changed = skippedRanges.length > 0 || asks.length > 0;
    const next = toSettledConversation(conversation, {
        position,
        gaps,
        heldSeq: undefined,
        nowMs: changed ? nowMs : conversation.updatedAtMs
    });
    const releasableSeqs = conversation.bufferedSeqs.filter((heldSeq) =>
        heldSeq <= position && input.liveHeldWaitedSeqs[heldSeq] !== undefined
    );
    const lastOwedSeq = releasableSeqs.at(-1) ?? input.lastOwedSeq;
    return {
        next,
        changed,
        releasableSeqs,
        passedPriorSeqs: computePassedPriorSeqs(
            conversation.lastContiguousSeq,
            releasableSeqs,
            input.liveHeldWaitedSeqs
        ),
        completesThrough:
            position > conversation.lastContiguousSeq && lastOwedSeq !== undefined && lastOwedSeq < position
                ? { [lastOwedSeq]: position }
                : {},
        skippedRanges,
        asks,
        nextLookAtMs: blocked
            ? nowMs + AL_SESSION_BLOCKED_LOOK_DELAY_MS
            : computeALSessionLookAtMs(next, carrier, nowMs),
        blocked
    };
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

/** A released copy whose waited sequence is neither delivered nor released waits on the released copy before it. */
function computePassedPriorSeqs(
    positionBefore: number,
    releasableSeqs: readonly number[],
    liveHeldWaitedSeqs: Readonly<Record<number, number>>
): Readonly<Record<number, number>> {
    return Object.fromEntries(releasableSeqs.flatMap((seq, index) => {
        const waitedSeq = liveHeldWaitedSeqs[seq]!;
        return waitedSeq <= positionBefore || releasableSeqs.includes(waitedSeq)
            ? []
            : [[seq, releasableSeqs[index - 1] ?? positionBefore]];
    }));
}

/**
 * When a lane of `carrier` must next look at a conversation: the lowest gap at its next ask, of this carrier, or else
 * at its give-up, since only the lowest gap may be skipped; every other gap only at its next ask of this carrier while
 * its give-up has not passed. `undefined` for none.
 */
export function computeALSessionLookAtMs(
    conversation: ALSessionConversation,
    carrier: ALSessionGap['carrier'],
    nowMs: number
): number | undefined {
    const [lowest, ...higher] = conversation.gaps;
    if (lowest === undefined) {
        return undefined;
    }
    const asksAtMs = higher.flatMap((gap) =>
        asksOver(gap, carrier) && toGiveUpAtMs(gap) > nowMs ? [gap.dueAtMs[0]!] : []
    );
    return Math.min(asksOver(lowest, carrier) ? lowest.dueAtMs[0]! : toGiveUpAtMs(lowest), ...asksAtMs);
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
    readonly nowMs: number;
}

function toSettledConversation(before: ALSessionConversation, input: SettledConversationInput): ALSessionConversation {
    const { position } = input;
    return {
        lastContiguousSeq: position,
        bufferedSeqs: [...before.bufferedSeqs, ...(input.heldSeq === undefined ? [] : [input.heldSeq])]
            .filter((heldSeq) => heldSeq > position)
            .sort((left, right) => left - right),
        updatedAtMs: input.nowMs,
        gaps: input.gaps.filter((gap) => gap.from > position)
    };
}

interface SettledPositionInput {
    readonly before: ALSessionConversation;
    /** The position, the held sequences, and an arriving copy's. */
    readonly knownSeqs: ReadonlySet<number>;
    /** Every sequence a delivery waits on: each live held copy's, and an arriving copy's prior. */
    readonly waitedSeqs: ReadonlySet<number>;
    readonly lowestGapFrom: number | undefined;
    readonly liveHeldWaitedSeqs: Readonly<Record<number, number>>;
}

/**
 * The highest known sequence below the lowest gap and below the lowest gone copy a delivery waits on that follows
 * sequences sent to others. A held copy whose slot is gone is passed from the sequence before it, its waiting delivery
 * then answered resync-required; past sequences sent to others the position stops below it while a delivery waits on
 * it. Telling the app such a copy expired is a later step's.
 */
function computeSettledPosition(input: SettledPositionInput): number {
    const { before, knownSeqs, waitedSeqs, liveHeldWaitedSeqs } = input;
    const stoppingSeqs = before.bufferedSeqs.filter((heldSeq) =>
        liveHeldWaitedSeqs[heldSeq] === undefined && waitedSeqs.has(heldSeq) && !knownSeqs.has(heldSeq - 1)
    );
    const stopSeq = Math.min(input.lowestGapFrom ?? Number.POSITIVE_INFINITY, ...stoppingSeqs);
    return Math.max(...[...knownSeqs].filter((known) => known < stopSeq));
}
