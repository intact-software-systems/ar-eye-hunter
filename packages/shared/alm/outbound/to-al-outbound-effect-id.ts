import type { PersistedALRecord } from '../../al-contracts/al-message-persistence/persisted-al-value-validation.ts';
import { toALSeqRangesText } from '../../al-contracts/al-seq-range.ts';
import type { ALOutboundPendingAckSnapshot } from '../al-runtime-state-snapshots.ts';
import type { ALOutboundRepairHint, ALOutboundSendAttemptIdentity } from './admission/al-outbound-admission-store.ts';
import type { ALOutboundCommitDispatchOptions } from './compute-al-outbound-dispatch.ts';
import type { ALOutboundFirstHopWaitSnapshot } from './first-hop/compute-al-outbound-first-hop-wait.ts';
import { toALOutboundPreparedFingerprint } from './to-al-outbound-prepared-fingerprint.ts';

export function toALOutboundEffectId(
    parts: readonly (number | string)[]
): string {
    return parts.map((part) => encodeURIComponent(String(part))).join(':');
}

/** The attempt identity of a message's first send; every repair, retransmit and resend names its own. */
export const AL_OUTBOUND_INITIAL_ATTEMPT_IDENTITY = 'initial';

/** The identity the sends of one dispatch carry: `initial` for a first send, its hint's for a repair. */
export function toALOutboundAttemptIdentity(options: Pick<ALOutboundCommitDispatchOptions, 'attemptIdentity'>): string {
    return options.attemptIdentity ?? AL_OUTBOUND_INITIAL_ATTEMPT_IDENTITY;
}

/**
 * One attempt of a message: its message, phase and attempt identity begin the effect id of every send of it, which
 * goes on with the copy's place and fingerprint.
 */
export interface ALOutboundMessageSendAttempt extends ALOutboundSendAttemptIdentity {
    readonly msgId: string;
}

/**
 * Whether `sendEffectIds` names a send of the attempt, whatever copy it sent: a copy re-planned from a changed layout
 * is a send of its own, but of the same attempt. Each part is encoded, so no other attempt's send shares the prefix.
 */
export function hasALOutboundAttemptSend(
    sendEffectIds: readonly string[],
    attempt: ALOutboundMessageSendAttempt
): boolean {
    return sendEffectIds.some((effectId) => isALOutboundAttemptSend(effectId, attempt));
}

/** Whether one send's effect id is a send of the attempt, whatever copy it sent. */
export function isALOutboundAttemptSend(effectId: string, attempt: ALOutboundMessageSendAttempt): boolean {
    return effectId.startsWith(`${toALOutboundEffectId(toAttemptSendParts(attempt))}:`);
}

function toAttemptSendParts(attempt: ALOutboundMessageSendAttempt): readonly string[] {
    return ['send', attempt.msgId, attempt.phase, attempt.attemptIdentity];
}

/** One attempt of a message, with the copies the message is planned with. */
export interface ALOutboundPlannedSendAttempt<TPrepared> extends ALOutboundMessageSendAttempt {
    readonly preparedMessages: readonly TPrepared[];
}

/** The send of one planned copy: its effect id, which the copy's place and content name within its attempt. */
export interface ALOutboundAttemptSend<TPrepared> {
    readonly effectId: string;
    readonly prepared: TPrepared;
    readonly preparedFingerprint: string;
}

/** The sends of one attempt, one per copy the message is planned with; a re-executed attempt names the same sends. */
export function toALOutboundAttemptSends<TPrepared>(
    attempt: ALOutboundPlannedSendAttempt<TPrepared>
): readonly ALOutboundAttemptSend<TPrepared>[] {
    const attemptParts = toAttemptSendParts(attempt);
    return attempt.preparedMessages.map((prepared, index) => {
        const preparedFingerprint = toALOutboundPreparedFingerprint(prepared);
        return {
            effectId: toALOutboundEffectId([...attemptParts, index, preparedFingerprint]),
            prepared,
            preparedFingerprint
        };
    });
}

/** A persisted record's attempt: a non-empty identity and the phase of a dispatch; `label` names the row in the error. */
export function decodeALOutboundSendAttemptIdentity(
    fields: PersistedALRecord,
    label: string
): ALOutboundSendAttemptIdentity {
    const { attemptIdentity, phase } = fields;
    if (typeof attemptIdentity !== 'string' || attemptIdentity.length === 0) {
        throw new TypeError(`Persisted AL ${label} attempt identity is invalid`);
    }
    if (phase !== 'immediate' && phase !== 'dequeue') {
        throw new TypeError(`Persisted AL ${label} phase is invalid`);
    }
    return { attemptIdentity, phase };
}

/** The timeout check a receipt row schedules for its next attempt; the row's attempt and deadline name it. */
export function toALOutboundAckTimeoutEffectId(
    pending: Pick<ALOutboundPendingAckSnapshot, 'msgId' | 'attempts' | 'deadlineAtMs'>
): string {
    return toALOutboundEffectId(['ack-timeout', pending.msgId, pending.attempts + 1, pending.deadlineAtMs]);
}

/** The one end of a message retained as work: a second retain of it is absorbed by the row the first wrote. */
export function toALOutboundEndMessageEffectId(msgId: string): string {
    return toALOutboundEffectId(['end-message', msgId]);
}

/** The timeout check a first-hop wait schedules for its next attempt; the wait's attempt and deadline name it. */
export function toALOutboundFirstHopTimeoutEffectId(
    wait: Pick<ALOutboundFirstHopWaitSnapshot, 'msgId' | 'attempts' | 'deadlineAtMs'>
): string {
    return toALOutboundEffectId(['first-hop-timeout', wait.msgId, wait.attempts + 1, wait.deadlineAtMs]);
}

/**
 * The hint a NACK or repair request raises, and the follow-up that carries what a served page left. The
 * gap names it -- the requester, the track and the missing ranges, the recipient a relay asked for, and the
 * request's number -- never the control that reported it: a NACK and a repair request naming the same gap
 * with one number are one hint, served once, and so is the rest of one page. A later frame's report of the
 * same gap is a new hint, whose sequences name the attempt of their number by their gap identity. The hint
 * keeps the hop that reported it, since each route's hint carries its route; its attempts name the receiver
 * alone, per (receiver, track, sequence, number): a page of N sequences is N attempt identities, and a
 * receiver's request reported directly and through a relay names the same ones. Each recipient a relay
 * reports one gap for is its own hint; a hint without ranges carries no number.
 */
export function toALOutboundRepairHintEffectId(msgId: string, request: ALOutboundRepairHint): string {
    return toALOutboundEffectId([
        'repair-hint',
        msgId,
        request.requestedByPeerId ?? '-',
        request.orderingTrackKey ?? '-',
        toALSeqRangesText(request.missingRanges),
        ...(request.logicalRecipientPeerId === undefined ? [] : [request.logicalRecipientPeerId]),
        ...(request.gapRequestNumber === undefined ? [] : [request.gapRequestNumber])
    ]);
}

/**
 * The attempt one paged sequence's repair belongs to: the receiver's request names it -- the receiver, the
 * track, the sequence and the request's number -- never the hop that reported it. Every later report of that
 * request, directly or through a relay, finds the attempt's identity, while the next number is a new attempt
 * that writes the sequence again.
 */
export function toALOutboundRepairGapAttemptIdentity(
    request: ALOutboundRepairHint,
    trackKey: string,
    seq: number
): string {
    return toALOutboundEffectId([
        'repair-gap',
        toRepairReceiver(request),
        trackKey,
        seq,
        ...(request.gapRequestNumber === undefined ? [] : [request.gapRequestNumber])
    ]);
}

/**
 * The requester a repair budget counts for: the receiver that misses the sequence -- the recipient a relay
 * asks for, else the peer that asks. A hop that carries a receiver's request earns it no second budget.
 */
export function toALOutboundRepairRequesterKey(
    request: Pick<ALOutboundRepairHint, 'requestedByPeerId' | 'logicalRecipientPeerId'>
): string {
    return toALOutboundEffectId([toRepairReceiver(request)]);
}

/** The receiver that misses a repaired sequence: the recipient a relay asks for, else the peer that asks. */
function toRepairReceiver(request: Pick<ALOutboundRepairHint, 'requestedByPeerId' | 'logicalRecipientPeerId'>): string {
    return request.logicalRecipientPeerId ?? request.requestedByPeerId ?? '-';
}
