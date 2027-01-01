import { Either } from '../../../resilience/Either.ts';
import {
    toALOutboundAttemptIdentity,
    toALOutboundEffectId,
    type ALOutboundMessageSendAttempt
} from '../to-al-outbound-effect-id.ts';

/**
 * What an attempt's identity says of its dispatch: the dispatch of the message's admission (the `initial` identity of
 * an immediate send, or a claim of a dequeued message's queue row), a resend a receipt wait made when its window
 * ended (the sender's ACK timeout, or its own hop's), or any other resend (a repair a peer asked for, a
 * `not-yet-in-sync` retry). A queue claim's number counts the claims of the row and not its sends: a claim that
 * failed before it dispatched is followed by a higher one that sends first, so the identity alone does not say
 * whether an earlier claim sent. Who observes the attempts of one message tells a first dispatch from a row claimed
 * again: the second identity it sees is the resend.
 */
export type ALOutboundAttemptDispatchKind = 'admission-dispatch' | 'receipt-timeout-resend' | 'other-resend';

/** The attempt count and deadline of the receipt window that ended, which name the resend it made. */
export interface ALOutboundEndedReceiptWindow {
    readonly attempts: number;
    readonly deadlineAtMs: number;
}

const SEND_EFFECT_LABEL = 'send';
const REPAIR_HINT_LABEL = 'repair-hint';
const ACK_TIMEOUT_TRIGGER = 'ack-timeout';
const FIRST_HOP_LABEL = 'first-hop';
const QUEUE_CLAIM_LABEL = 'queue';
const QUEUE_CLAIM_PATTERN = new RegExp(`^\\["${QUEUE_CLAIM_LABEL}",\\d+,`, 'u');

/** The repair hint a receipt's ended window commits, once per window; its effect id is its resend's identity. */
export function toALOutboundAckTimeoutRepairHintEffectId(msgId: string, ended: ALOutboundEndedReceiptWindow): string {
    return toALOutboundEffectId([REPAIR_HINT_LABEL, msgId, ACK_TIMEOUT_TRIGGER, ended.attempts, ended.deadlineAtMs]);
}

/** The identity of the resend a first-hop wait makes when its window ends. */
export function toALOutboundFirstHopResendIdentity(msgId: string, next: ALOutboundEndedReceiptWindow): string {
    return toALOutboundEffectId([FIRST_HOP_LABEL, msgId, next.attempts, next.deadlineAtMs]);
}

/**
 * The effect id of the first send of a copy that goes again under an id of its own, named as the resend it is of its
 * message, after the receipt wait number `endedWaits`. An id that names no send stays.
 */
export function toALOutboundResendEffectId(sendEffectId: string, endedWaits: number): string {
    return decodeALOutboundSendEffectId(sendEffectId).fold(
        () => sendEffectId,
        ({ msgId, attemptIdentity }) => {
            const ended = { attempts: endedWaits, deadlineAtMs: 0 };
            const resend = encodeURIComponent(toALOutboundAckTimeoutRepairHintEffectId(msgId, ended));
            return sendEffectId.replace(`:${encodeURIComponent(attemptIdentity)}:`, `:${resend}:`);
        }
    );
}

/** The identity of a dequeued message's dispatch: the claim of its queue row, by number and first reservation. */
export function toALOutboundQueueClaimIdentity(claims: number, reservedAt: string | null): string {
    return JSON.stringify([QUEUE_CLAIM_LABEL, claims, reservedAt]);
}

/** The attempt a send's effect id names; a text that is no send's effect id is refused as a value. */
export function decodeALOutboundSendEffectId(effectId: string): Either<string, ALOutboundMessageSendAttempt> {
    const parts = decodeEffectIdParts(effectId);
    if (parts === undefined || parts.length !== 6 || parts[0] !== SEND_EFFECT_LABEL) {
        return Either.ofLeft('The effect id names no send');
    }
    const [, msgId, phase, attemptIdentity] = parts;
    if ((phase !== 'immediate' && phase !== 'dequeue') || attemptIdentity.length === 0) {
        return Either.ofLeft('The send effect id names no attempt');
    }
    return Either.ofRight({ msgId, phase, attemptIdentity });
}

/**
 * A repair hint a peer asked for carries the peer's id where an ended window's carries its trigger, so a peer named
 * `ack-timeout` would read as one; no peer id is.
 */
export function resolveALOutboundAttemptDispatchKind(attemptIdentity: string): ALOutboundAttemptDispatchKind {
    if (attemptIdentity === toALOutboundAttemptIdentity({}) || QUEUE_CLAIM_PATTERN.test(attemptIdentity)) {
        return 'admission-dispatch';
    }
    const parts = decodeEffectIdParts(attemptIdentity) ?? [];
    const endedWindow = parts[0] === FIRST_HOP_LABEL ||
        (parts[0] === REPAIR_HINT_LABEL && parts[2] === ACK_TIMEOUT_TRIGGER);
    return endedWindow ? 'receipt-timeout-resend' : 'other-resend';
}

function decodeEffectIdParts(effectId: string): readonly string[] | undefined {
    try {
        return effectId.split(':').map((part) => decodeURIComponent(part));
    }
    catch {
        return undefined;
    }
}
