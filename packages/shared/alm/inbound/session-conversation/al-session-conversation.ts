import type { ALDeliveryCarrier } from '../../../al-contracts/al-control-value-codec.ts';
import type { PersistedALRecord } from '../../../al-contracts/al-message-persistence/persisted-al-value-validation.ts';
import {
    AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER,
    AL_MESSAGE_RESOURCE_LIMITS
} from '../../../al-contracts/al-message-resource-limits.ts';
import type { ALOrderingTrackSnapshot, ALSeqRange } from '../../../al-contracts/al-runtime.ts';
import { computeALSeqRangeDifference } from '../../../al-contracts/al-seq-range.ts';
import {
    decodeALAdmissionArray,
    decodeALAdmissionCarrier,
    decodeALAdmissionNumber,
    decodeALAdmissionRecord,
    decodeALAdmissionSeqRanges,
    decodeALAdmissionString
} from '../../al-admission-value-validation.ts';
import type { ALOrderingObserver } from '../admission/resolve-al-ordering-observer-role.ts';
import type { ALInboundAdmissionObservations } from '../al-inbound-admission-store.ts';
import type { ALInboundMessageReference } from '../al-inbound-canonical-message.ts';
import { computeALGapRenewalDelayMs } from '../gap-renewal/compute-al-inbound-gap-renewal.ts';
import type { ALInboundOrderingSkipReason } from './al-inbound-ordering-skip.ts';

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

/** The conversation a record belongs to, as the app knows it: a notice names it after a reload. */
export interface ALSessionConversationName {
    readonly orderingKey: string;
    readonly senderId: string;
    readonly epoch: number;
}

/** A copy stored for delivery and not yet known delivered, when its message expires, and the message. */
export interface ALSessionArrived {
    readonly seq: number;
    readonly expiresAtMs: number;
    /**
     * Until when the page can still deliver it: the end of its slot, restated here by every commit that writes the slot
     * and the record together (`toALSessionDeliverableRestated`); a later write of an owned slot keeps its owner's end.
     * Its message's end until the admission that stores it writes one. After `expiresAtMs` only where a claim that handed
     * the copy to the app kept its slot until the claim's lease ends (`computeALSessionDeliveryLeaseMutations`).
     */
    readonly deliverableUntilMs: number;
    readonly message: ALInboundMessageReference;
}

/** The lane telling a notice now, which no other lane tells until `untilMs`. */
export interface ALSessionNoticeTelling {
    readonly workerId: string;
    readonly untilMs: number;
}

/** A range the session skips, still to tell its app, in its place in the delivery chain. */
export interface ALSessionNotice {
    readonly fromSeq: number;
    readonly throughSeq: number;
    readonly reason: ALInboundOrderingSkipReason;
    readonly carrier: ALDeliveryCarrier;
    /** The copy whose step stored the notice, whose rows a look that tells it reads. */
    readonly message: ALInboundMessageReference;
    /** `null` while no lane is telling it. */
    readonly telling: ALSessionNoticeTelling | null;
}

/**
 * A session's record of one conversation: its position and held copies, as the WS server's snapshot holds them, the
 * gaps still open above the position, lowest first, the copies stored and not yet known delivered, and the notices
 * still to tell, lowest first. A gap lists only sequences a record said were sent to this session, so what was sent to
 * others is never asked for, however later arrivals split or fill it. A gap keeps its terms when an arrival splits it,
 * and gaps that touch keep theirs apart. It is stored where the WS server stores its snapshot, which lists no gaps
 * (`isALSessionConversation`).
 */
export interface ALSessionConversation extends ALOrderingTrackSnapshot, ALSessionConversationName {
    readonly gaps: readonly ALSessionGap[];
    readonly arrived: readonly ALSessionArrived[];
    readonly notices: readonly ALSessionNotice[];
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
    conversation: ALSessionConversation,
    snapshot: ALOrderingTrackSnapshot
): ALSessionConversation {
    const position = snapshot.lastContiguousSeq;
    return {
        ...conversation,
        ...snapshot,
        gaps: conversation.gaps.flatMap((gap) =>
            gap.to <= position ? [] : [{ ...gap, from: Math.max(gap.from, position + 1) }]
        )
    };
}

/** A notice of `range` for `reason`, untold, named by the carrier and copy of the step that stores it. */
export function toALSessionNotice(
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

/**
 * A record's notices with `added` stored beside `kept`: a sequence a notice already holds, told or being told, gets no
 * second notice whatever the reason, so each skip is told once; what is left of an added range is stored in its parts.
 * Every step that adds a notice stores its record's notices through this.
 */
export function toALSessionNoticesAdded(
    kept: readonly ALSessionNotice[],
    added: readonly ALSessionNotice[]
): readonly ALSessionNotice[] {
    const notices = added.reduce<readonly ALSessionNotice[]>(
        (stored, notice) => [
            ...stored,
            ...stored
                .reduce<readonly ALSeqRange[]>(
                    (left, each) => computeALSeqRangeDifference(left, { from: each.fromSeq, to: each.throughSeq }),
                    [{ from: notice.fromSeq, to: notice.throughSeq }]
                )
                .map((part) => ({ ...notice, fromSeq: part.from, throughSeq: part.to }))
        ],
        kept
    );
    const sorted = [...notices].sort((left, right) => left.fromSeq - right.fromSeq);
    assertALSessionNoticesApart(sorted);
    return sorted;
}

/** The notices of a stored position: none for the WS server's snapshot. */
export function toALSessionNotices(snapshot: ALOrderingTrackSnapshot | undefined): readonly ALSessionNotice[] {
    return isALSessionConversation(snapshot) ? snapshot.notices : [];
}

/**
 * A session look's progress move: forward, to no further than the position, never past a released copy whose delivery is still
 * owed, which completes the progress itself, and never past a notice the record keeps: what it passes was told.
 */
export function isALSessionPassedProgressStep(
    completedThrough: number,
    observed: ALInboundAdmissionObservations,
    written: ALOrderingTrackSnapshot
): boolean {
    const observedCompletedThrough = observed.deliveryProgress?.value?.completedThrough ?? 0;
    const owedSeqs = (observed.ordering?.buffered ?? []).flatMap((slot) =>
        slot.delivery !== undefined && slot.seq > observedCompletedThrough ? [slot.seq] : []
    );
    const keptNotice = toALSessionNotices(written).find((notice) => notice.fromSeq <= completedThrough);
    return observedCompletedThrough < completedThrough && completedThrough <= written.lastContiguousSeq &&
        completedThrough < Math.min(Number.POSITIVE_INFINITY, ...owedSeqs) && keptNotice === undefined;
}

/** The session fields of a stored record: its name, its gaps, its arrived copies and its notices. */
export function decodeALSessionConversationFields(
    value: PersistedALRecord,
    snapshot: ALOrderingTrackSnapshot
): Omit<ALSessionConversation, keyof ALOrderingTrackSnapshot> {
    return {
        orderingKey: decodeALAdmissionString(value['orderingKey']),
        senderId: decodeALAdmissionString(value['senderId']),
        epoch: decodeALAdmissionNumber(value['epoch']),
        gaps: decodeALSessionConversationGaps(value['gaps'], snapshot),
        arrived: decodeALAdmissionArray(value['arrived'], decodeArrived),
        notices: decodeNotices(value['notices'])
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

/** The fields a stored record holds beside the WS server's snapshot. */
export const AL_SESSION_CONVERSATION_FIELDS = [
    'orderingKey',
    'senderId',
    'epoch',
    'gaps',
    'arrived',
    'notices'
] as const;
const GAP_FIELDS = ['from', 'to', 'message', 'carrier', 'dueAtMs', 'ask'] as const;
const NOTICE_FIELDS = ['fromSeq', 'throughSeq', 'reason', 'carrier', 'message', 'telling'] as const;
const NOTICE_REASONS: ReadonlySet<string> = new Set<ALInboundOrderingSkipReason>([
    'delivery-unfinished',
    'gave-up',
    'held-message-expired',
    'held-message-lost',
    'held-message-replaced',
    'held-message-refused',
    'started-here'
]);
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
    return {
        message: decodeMessageReference(entry.message),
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

function decodeMessageReference(value: unknown): ALInboundMessageReference {
    const message = decodeALAdmissionRecord(value, ['senderId', 'msgId']);
    return { senderId: decodeALAdmissionString(message.senderId), msgId: decodeALAdmissionString(message.msgId) };
}

function decodeArrived(value: unknown): ALSessionArrived {
    const arrived = decodeALAdmissionRecord(value, ['seq', 'expiresAtMs', 'deliverableUntilMs', 'message']);
    return {
        seq: decodeALAdmissionNumber(arrived.seq),
        expiresAtMs: decodeALAdmissionNumber(arrived.expiresAtMs),
        deliverableUntilMs: decodeALAdmissionNumber(arrived.deliverableUntilMs),
        message: decodeMessageReference(arrived.message)
    };
}

function isNoticeReason(value: unknown): value is ALInboundOrderingSkipReason {
    return typeof value === 'string' && NOTICE_REASONS.has(value);
}

/** Stored notices are ordered, apart and each a range with a known reason. */
function decodeNotices(value: unknown): readonly ALSessionNotice[] {
    const notices = decodeALAdmissionArray(value, (entry): ALSessionNotice => {
        const notice = decodeALAdmissionRecord(entry, NOTICE_FIELDS);
        const reason = notice.reason;
        if (!isNoticeReason(reason)) {
            throw new TypeError('Persisted conversation notice must name a known reason');
        }
        return {
            fromSeq: decodeALAdmissionNumber(notice.fromSeq),
            throughSeq: decodeALAdmissionNumber(notice.throughSeq),
            reason,
            carrier: decodeALAdmissionCarrier(notice.carrier),
            message: decodeMessageReference(notice.message),
            telling: notice.telling === null ? null : decodeTelling(notice.telling)
        };
    });
    assertALSessionNoticesApart(notices);
    return notices;
}

/** A record's notices are ranges, lowest first and apart: what its decoder reads and every step that adds one keeps. */
function assertALSessionNoticesApart(notices: readonly ALSessionNotice[]): void {
    if (
        notices.some((notice, index) =>
            notice.throughSeq < notice.fromSeq || notice.fromSeq <= (notices[index - 1]?.throughSeq ?? 0)
        )
    ) {
        throw new TypeError('Persisted conversation notices must be ranges, lowest first and apart');
    }
}

function decodeTelling(value: unknown): ALSessionNoticeTelling {
    const telling = decodeALAdmissionRecord(value, ['workerId', 'untilMs']);
    return { workerId: decodeALAdmissionString(telling.workerId), untilMs: decodeALAdmissionNumber(telling.untilMs) };
}
