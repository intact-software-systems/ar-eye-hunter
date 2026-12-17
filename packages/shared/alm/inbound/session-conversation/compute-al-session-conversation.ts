import { AL_MESSAGE_RESOURCE_LIMITS } from '../../../al-contracts/al-message-resource-limits.ts';
import type { ALSeqRange } from '../../../al-contracts/al-runtime.ts';
import { isALOrderingInformativePrior } from '../admission/is-al-ordering-track-start-owed.ts';
import type { ALSessionConversation } from './al-session-conversation.ts';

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
        next: ALSessionConversation;
        /** The live held copies the position passed, lowest first. */
        releasableSeqs: readonly number[];
        /** The gaps below a copy that is held, which its gap request asks for; none for a copy delivered now. */
        missingRanges: readonly ALSeqRange[];
    }>;

const RESYNC_REQUIRED: ALSessionArrivalStep = { status: 'resync-required' };

/**
 * A session's arrival rule. Every open gap loses what lies after the copy's prior up to the copy: the copy is here, and
 * the rest was sent only to others. What lies between the highest sequence known below the copy and its prior opens a
 * gap. The prior is the record's where it names sends above the position (`isALOrderingInformativePrior`), else the
 * sequence before the copy. With no record held, a recorded copy that owes no start is entered at; any other first
 * copy opens its gap from 1.
 *
 * The position is then the highest known sequence below the lowest gap left, and the live held copies it passes are
 * released, but for those a delivered copy's prior steps over: they contradict its record, which says they were sent
 * to others, and are let go. A held copy whose slot is gone is passed from the sequence before it, as before this
 * record, its waiting delivery then answered resync-required; past sequences sent to others the position stops below
 * it while a delivery waits on it, the copy's or a live held one's. Telling the app such a copy expired is a later
 * step's.
 */
export function computeALSessionArrival(input: ComputeALSessionArrivalInput): ALSessionArrivalStep {
    const { conversation, copy, nowMs } = input;
    if (conversation === undefined && copy.priorSeq !== undefined && !input.startOwed) {
        return {
            status: 'entered',
            next: { lastContiguousSeq: copy.seq, bufferedSeqs: [], updatedAtMs: nowMs, gaps: [] },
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
    const gaps = computeArrivalGaps(before, copy.seq, priorSeq);
    const position = computeSettledPosition({ before, seq: copy.seq, priorSeq, gaps, input });
    const held = position < copy.seq;
    if (held && before.bufferedSeqs.length >= AL_MESSAGE_RESOURCE_LIMITS.bufferedMessages) {
        return RESYNC_REQUIRED;
    }
    const steppedOver = (heldSeq: number) => !held && priorSeq < heldSeq && heldSeq < copy.seq;
    return {
        status: held ? 'gap' : copy.seq === before.lastContiguousSeq + 1 ? 'in-order' : 'omitted',
        next: {
            lastContiguousSeq: position,
            bufferedSeqs: [...before.bufferedSeqs, ...(held ? [copy.seq] : [])]
                .filter((heldSeq) => heldSeq > position)
                .sort((left, right) => left - right),
            updatedAtMs: nowMs,
            gaps
        },
        releasableSeqs: before.bufferedSeqs.filter((heldSeq) =>
            heldSeq <= position && input.liveHeldWaitedSeqs[heldSeq] !== undefined && !steppedOver(heldSeq)
        ),
        missingRanges: held ? gaps.filter((gap) => gap.to < copy.seq) : []
    };
}

/** The open gaps once the copy at `seq`, whose prior is `priorSeq`, arrived. */
function computeArrivalGaps(
    before: ALSessionConversation,
    seq: number,
    priorSeq: number
): readonly ALSeqRange[] {
    const missing = new Set(before.gaps.flatMap((gap) => toSeqs(gap.from, gap.to)));
    toSeqs(priorSeq + 1, seq).forEach((passed) => missing.delete(passed));
    const knownBelowSeq = Math.max(before.lastContiguousSeq, ...before.bufferedSeqs.filter((held) => held < seq));
    toSeqs(knownBelowSeq + 1, priorSeq).forEach((owed) => missing.add(owed));
    return toRanges([...missing].sort((left, right) => left - right));
}

interface SettledPositionInput {
    readonly before: ALSessionConversation;
    readonly seq: number;
    readonly priorSeq: number;
    readonly gaps: readonly ALSeqRange[];
    readonly input: ComputeALSessionArrivalInput;
}

/**
 * The highest known sequence below the lowest gap and below the lowest gone copy a delivery waits on that follows
 * sequences sent to others.
 */
function computeSettledPosition({ before, seq, priorSeq, gaps, input }: SettledPositionInput): number {
    const { liveHeldWaitedSeqs } = input;
    const knownSeqs = new Set([before.lastContiguousSeq, ...before.bufferedSeqs, seq]);
    const waitedSeqs = new Set([priorSeq, ...Object.values(liveHeldWaitedSeqs)]);
    const stoppingSeqs = before.bufferedSeqs.filter((heldSeq) =>
        liveHeldWaitedSeqs[heldSeq] === undefined && waitedSeqs.has(heldSeq) && !knownSeqs.has(heldSeq - 1)
    );
    const stopSeq = Math.min(gaps[0]?.from ?? Number.POSITIVE_INFINITY, ...stoppingSeqs);
    return Math.max(...[...knownSeqs].filter((known) => known < stopSeq));
}

/** `from` through `to`; none where `to` is below `from`. */
function toSeqs(from: number, to: number): readonly number[] {
    return Array.from({ length: Math.max(0, to - from + 1) }, (_, offset) => from + offset);
}

/** Sorted distinct sequences as their runs. */
function toRanges(seqs: readonly number[]): readonly ALSeqRange[] {
    const ranges: ALSeqRange[] = [];
    for (const seq of seqs) {
        const last = ranges.at(-1);
        if (last !== undefined && last.to + 1 === seq) {
            ranges[ranges.length - 1] = { from: last.from, to: seq };
        }
        else {
            ranges.push({ from: seq, to: seq });
        }
    }
    return ranges;
}
