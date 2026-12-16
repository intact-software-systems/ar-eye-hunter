import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { isALFrozenMulticastRecipient } from '../../../al-contracts/al-frozen-multicast-audience.ts';
import {
    resolveALOrderingPriorSeq,
    type ALOrderingObserverRole,
    type ALOrderingTrackSnapshot
} from '../../../al-contracts/al-runtime.ts';
import { isALOrderingInformativePrior } from './is-al-ordering-track-start-owed.ts';

/**
 * Which tracks an inbound runtime observes, fixed where it is composed: `addressed` for a session, which observes only
 * copies addressed to it, `every-track` for the WS server, which stays its clients' ordering hop.
 */
export type ALOrderingObserver = 'addressed' | 'every-track';

export interface ResolveALOrderingObserverRoleInput {
    readonly msg: ALMessage;
    readonly selfPeerId: string;
    /** Whether this admission delivers the copy here, now or on its release from a gap's buffer. */
    readonly delivering: boolean;
    readonly observer: ALOrderingObserver;
}

/**
 * A position depends only on the copies addressed to the session: one it delivers is observed in order, one frozen to
 * it that it may not deliver is witnessed, and a peer outside the frozen audience or a pure relay observes nothing.
 * The receipt mode is not read, so an unreceipted frozen copy is witnessed too.
 */
export function resolveALOrderingObserverRole(input: ResolveALOrderingObserverRoleInput): ALOrderingObserverRole {
    if (input.observer === 'every-track' || input.delivering) {
        return 'recipient';
    }
    return isALFrozenMulticastRecipient(input.msg.targets, input.selfPeerId) ? 'witness' : 'none';
}

/** A copy at one observer, and the position that observer holds on the copy's track (`0` for none). */
export interface ResolveALOrderingObserverPriorSeqInput {
    readonly msg: ALMessage;
    readonly selfPeerId: string;
    readonly observer: ALOrderingObserver;
    readonly lastContiguousSeq: number;
}

/**
 * The prior a copy names for its observer. A session reads the copy's record (`resolveALOrderingPriorSeq`). The WS
 * server orders only the sequences a browser origin sent it, the others having gone over RTC, so it reads the carrier
 * prior that origin's WS-leg copy states, no lower than its own position: a WS send the origin no longer lists is one
 * the server already holds. A copy that states no carrier prior is read by its record there too.
 */
export function resolveALOrderingObserverPriorSeq(input: ResolveALOrderingObserverPriorSeqInput): number | undefined {
    const carrierPriorSeq = input.msg.ordering?.carrierPriorSeq;
    return input.observer === 'every-track' && carrierPriorSeq !== undefined
        ? Math.max(carrierPriorSeq, input.lastContiguousSeq)
        : resolveALOrderingPriorSeq(input.msg, input.selfPeerId);
}

/** A copy above an observer's position, the prior it names there, and the sequence that position expects next. */
export interface ComputeALOrderingMissingSpanInput {
    readonly msg: ALMessage;
    readonly observer: ALOrderingObserver;
    readonly seq: number;
    /** The prior `resolveALOrderingObserverPriorSeq` read; `undefined` when no authority recorded the copy. */
    readonly priorSeq: number | undefined;
    readonly lastContiguousSeq: number;
    readonly expectedSeq: number;
    /** The track as the observer holds it, its buffered sequences above the position; `undefined` for none. */
    readonly snapshot: ALOrderingTrackSnapshot | undefined;
    /** The positions each buffered copy is released at, by its sequence; a copy without one has none or is absent. */
    readonly bufferedPriorSeqs: Readonly<Record<number, readonly number[]>>;
}

/** The sequences a gap asks for, `from` through `through`, buffered ones aside. */
export interface ALOrderingMissingSpan {
    readonly from: number;
    readonly through: number;
}

/**
 * What a copy above the position says is missing: everything from the position up to the record's prior, or up to the
 * copy where its prior says nothing. At the WS server a WS-leg copy's carrier prior names the one sequence it is owed,
 * `0` or one at the position naming none: the sequences below it went over either carrier, and its own copy names the
 * next one down (`computeALCarrierPriorMissingSpan`).
 */
export function computeALOrderingMissingSpan(input: ComputeALOrderingMissingSpanInput): ALOrderingMissingSpan {
    const carrierPrior = input.observer === 'every-track' && input.msg.ordering?.carrierPriorSeq !== undefined;
    if (carrierPrior && input.priorSeq !== undefined) {
        return computeALCarrierPriorMissingSpan(input, input.priorSeq);
    }
    const prior = { priorSeq: input.priorSeq, lastContiguousSeq: input.lastContiguousSeq, seq: input.seq };
    return {
        from: input.expectedSeq,
        through: isALOrderingInformativePrior(prior) ? prior.priorSeq : input.seq - 1
    };
}

/**
 * The WS send a carrier prior is owed. Where the server already buffers the send it names, the copy waits behind that
 * one, so it asks for what that one still waits for, down a chain of buffered copies each followed at the lowest prior
 * it is released at, the one it waits on first: a gap always names a send it lacks. A chain that reaches a copy naming
 * no prior, or one at the position, asks from the position up to that copy, as a copy with no carrier prior does; the
 * position's next sequence is never buffered.
 */
function computeALCarrierPriorMissingSpan(
    input: ComputeALOrderingMissingSpanInput,
    priorSeq: number
): ALOrderingMissingSpan {
    let owedSeq = priorSeq;
    while (input.snapshot?.bufferedSeqs.includes(owedSeq)) {
        const priorSeqs = input.bufferedPriorSeqs[owedSeq];
        const belowSeq = priorSeqs === undefined || priorSeqs.length === 0 ? undefined : Math.min(...priorSeqs);
        if (belowSeq === undefined || belowSeq <= input.lastContiguousSeq) {
            return { from: input.expectedSeq, through: owedSeq - 1 };
        }
        owedSeq = belowSeq;
    }
    return { from: owedSeq, through: owedSeq };
}

/** The slots of a track between the progress and `beforeSeq`, and which tracks the runtime reading them observes. */
export interface ALInboundSlotRange {
    readonly trackKey: string;
    readonly completedThrough: number;
    readonly beforeSeq: number;
    readonly observer: ALOrderingObserver;
}

/** How a read asks for a track's slots in a range: the sequences it reads one by one, then whether it lists the rest. */
export interface ALInboundSlotScan {
    readonly pointReadSeqs: readonly number[];
    readonly lists: boolean;
}

/** How many sequences above the progress the WS server reads one by one before it lists its track's slots. */
const AL_INBOUND_POINT_READ_SPAN = 8;

/**
 * A session lists the track's slots, as on `main`. The WS server reads the first `AL_INBOUND_POINT_READ_SPAN`
 * sequences of the range one by one and lists only past them, so a run of copies released past sequences with no stored
 * slot costs each delivery a few reads, not a list of the run (D1106).
 */
export function computeALInboundSlotScan(range: ALInboundSlotRange): ALInboundSlotScan {
    if (range.observer !== 'every-track') {
        return { pointReadSeqs: [], lists: true };
    }
    const listedFromSeq = Math.min(range.completedThrough + 1 + AL_INBOUND_POINT_READ_SPAN, range.beforeSeq);
    return {
        pointReadSeqs: Array.from(
            { length: Math.max(0, listedFromSeq - range.completedThrough - 1) },
            (_, offset) => range.completedThrough + 1 + offset
        ),
        lists: listedFromSeq < range.beforeSeq
    };
}

/** The listed slots a read asks about after its point reads: a session's in listed order, the WS server's lowest first. */
export function toALInboundListedSlots<T extends Readonly<{ seq: number; }>>(
    slots: readonly T[],
    range: ALInboundSlotRange
): readonly T[] {
    if (range.observer !== 'every-track') {
        return slots;
    }
    const listedFromSeq = range.completedThrough + 1 + AL_INBOUND_POINT_READ_SPAN;
    return slots
        .filter((slot) => listedFromSeq <= slot.seq && slot.seq < range.beforeSeq)
        .sort((left, right) => left.seq - right.seq);
}
