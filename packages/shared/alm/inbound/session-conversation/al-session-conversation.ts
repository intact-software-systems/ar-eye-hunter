import type { ALDeliveryCarrier } from '../../../al-contracts/al-control-value-codec.ts';
import {
    AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER,
    AL_MESSAGE_RESOURCE_LIMITS
} from '../../../al-contracts/al-message-resource-limits.ts';
import type { ALOrderingTrackSnapshot, ALSeqRange } from '../../../al-contracts/al-runtime.ts';
import {
    decodeALAdmissionArray,
    decodeALAdmissionCarrier,
    decodeALAdmissionNumber,
    decodeALAdmissionRecord,
    decodeALAdmissionSeqRanges,
    decodeALAdmissionString
} from '../../al-admission-value-validation.ts';
import type { ALOrderingObserver } from '../admission/resolve-al-ordering-observer-role.ts';
import type { ALInboundMessageReference } from '../al-inbound-canonical-message.ts';
import { computeALGapRenewalDelayMs } from '../gap-renewal/compute-al-inbound-gap-renewal.ts';

/** What a gap's asks send: the peer the gap NACK of the copy that revealed it went to, and whether that NACK was signed. */
export interface ALSessionGapAsk {
    readonly toPeerId: string;
    readonly traceId: string;
    readonly signsForRecipient: boolean;
}

/** When a gap asks again and gives up, and what it asks with: fixed by the admission that wrote the gap's opening. */
export interface ALSessionGapTerms {
    /** The copy that revealed the gap, which its asks name. */
    readonly message: ALInboundMessageReference;
    /** The carrier of the copy that revealed the gap: only that carrier's lane can resolve the peer it asks. */
    readonly carrier: ALDeliveryCarrier;
    /** The instants left, lowest first: each but the last asks again, the last gives up. Never empty. */
    readonly dueAtMs: readonly number[];
    /** `null` where the copy that revealed the gap allows no repair; its `dueAtMs` is then the give-up alone. */
    readonly ask: ALSessionGapAsk | null;
}

/** Sequences sent to this session that it has not received, and the terms they wait under. */
export interface ALSessionGap extends ALSeqRange, ALSessionGapTerms {}

/**
 * A session's record of one conversation: its position and held copies, as the WS server's snapshot holds them, and the
 * gaps still open above the position, lowest first. A gap lists only sequences a record said were sent to this session,
 * so what was sent to others is never asked for, however later arrivals split or fill it. A gap keeps its terms when an
 * arrival splits it, and gaps that touch keep theirs apart. It is stored where the WS server stores its snapshot; a
 * session reads a row without gaps, which the version before wrote, as no record.
 */
export interface ALSessionConversation extends ALOrderingTrackSnapshot {
    readonly gaps: readonly ALSessionGap[];
}

/** Whether a stored position, decoded or raw, is a session's conversation: it lists its gaps. */
export function isALSessionConversation(snapshot: object | undefined): snapshot is ALSessionConversation {
    return snapshot !== undefined && 'gaps' in snapshot;
}

/**
 * The track as the observer reads it from the store: a session holds only its conversation's record, so a position the
 * version before stored without gaps is no record, and the conversation starts anew.
 */
export function toALObservedOrderingSnapshot(
    snapshot: ALOrderingTrackSnapshot | undefined,
    observer: ALOrderingObserver
): ALOrderingTrackSnapshot | undefined {
    return observer === 'addressed' && !isALSessionConversation(snapshot) ? undefined : snapshot;
}

export interface ToALSessionGapTermsInput {
    readonly message: ALInboundMessageReference;
    readonly carrier: ALDeliveryCarrier;
    readonly ask: ALSessionGapAsk | null;
    /** When the gap opened. */
    readonly nowMs: number;
    /** The factor the lane that opened the gap stretches every interval by, drawn once when the lane was built. */
    readonly stretch: number;
}

/**
 * The terms a gap opens under: an ask after each renewal interval but the last, stretched, and the give-up at the end
 * of the last; a gap that allows no repair holds only the give-up.
 */
export function toALSessionGapTerms(input: ToALSessionGapTermsInput): ALSessionGapTerms {
    const dueAtMs: number[] = [];
    let atMs = input.nowMs;
    for (let number = AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER;; number += 1) {
        const delayMs = computeALGapRenewalDelayMs(number, input.stretch);
        if (delayMs === undefined) {
            break;
        }
        atMs += delayMs;
        dueAtMs.push(atMs);
    }
    const { message, carrier, ask } = input;
    return { message, carrier, dueAtMs: ask === null ? [atMs] : dueAtMs, ask };
}

/** The record with the gaps an arrival opened, under the terms the admission that commits it gives them. */
export function toALSessionArmedConversation(
    conversation: ALSessionConversation,
    openedGaps: readonly ALSeqRange[],
    terms: ALSessionGapTerms
): ALSessionConversation {
    return {
        ...conversation,
        gaps: [...conversation.gaps, ...openedGaps.map((range) => ({ ...range, ...terms }))]
            .sort((left, right) => left.from - right.from)
    };
}

/** The record once its position moved to `snapshot`'s: what the position passed is no longer a gap. */
export function toALSessionConversationAt(
    gaps: readonly ALSessionGap[],
    snapshot: ALOrderingTrackSnapshot
): ALSessionConversation {
    const position = snapshot.lastContiguousSeq;
    return {
        ...snapshot,
        gaps: gaps.flatMap((gap) => gap.to <= position ? [] : [{ ...gap, from: Math.max(gap.from, position + 1) }])
    };
}

/** A stored record's gaps, which lie above its position, hold none of its buffered sequences and are fully timed. */
export function decodeALSessionConversationGaps(
    value: unknown,
    snapshot: ALOrderingTrackSnapshot
): readonly ALSessionGap[] {
    const entries = decodeALAdmissionArray(value, (entry) => decodeALAdmissionRecord(entry, GAP_FIELDS));
    const ranges = decodeALAdmissionSeqRanges(entries.map((entry) => ({ from: entry.from, to: entry.to })));
    const gaps = entries.map((entry, index) => ({ ...ranges[index]!, ...decodeGapTerms(entry) }));
    if (
        gaps.some((gap) => gap.from <= snapshot.lastContiguousSeq) ||
        snapshot.bufferedSeqs.some((seq) => gaps.some((gap) => gap.from <= seq && seq <= gap.to))
    ) {
        throw new TypeError('Persisted conversation gaps must lie above the position and hold no buffered sequence');
    }
    return gaps;
}

const GAP_FIELDS = ['from', 'to', 'message', 'carrier', 'dueAtMs', 'ask'] as const;
const ASK_FIELDS = ['toPeerId', 'traceId', 'signsForRecipient'] as const;

function decodeGapTerms(value: unknown): ALSessionGapTerms {
    const entry = decodeALAdmissionRecord(value, GAP_FIELDS);
    const dueAtMs = decodeALAdmissionArray(entry.dueAtMs, decodeALAdmissionNumber);
    const ask = entry.ask === null ? null : decodeGapAsk(entry.ask);
    const most = ask === null ? 1 : AL_MESSAGE_RESOURCE_LIMITS.gapRenewalIntervalsMs.length;
    if (
        dueAtMs.length === 0 || dueAtMs.length > most || dueAtMs.some((atMs, index) => atMs < (dueAtMs[index - 1] ?? 0))
    ) {
        throw new TypeError('Persisted conversation gap must hold its give-up and at most its asks, in order');
    }
    const message = decodeALAdmissionRecord(entry.message, ['senderId', 'msgId']);
    return {
        message: { senderId: decodeALAdmissionString(message.senderId), msgId: decodeALAdmissionString(message.msgId) },
        carrier: decodeALAdmissionCarrier(entry.carrier),
        dueAtMs,
        ask
    };
}

function decodeGapAsk(value: unknown): ALSessionGapAsk {
    const ask = decodeALAdmissionRecord(value, ASK_FIELDS);
    if (typeof ask.signsForRecipient !== 'boolean') {
        throw new TypeError('Persisted conversation gap ask must say whether it signs');
    }
    return {
        toPeerId: decodeALAdmissionString(ask.toPeerId),
        traceId: decodeALAdmissionString(ask.traceId),
        signsForRecipient: ask.signsForRecipient
    };
}
