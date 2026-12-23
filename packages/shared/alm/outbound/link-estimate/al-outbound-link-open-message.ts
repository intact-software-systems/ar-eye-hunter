import type { ALDeliverySettlement } from '../../delivery/al-delivery-lifecycle.ts';

/**
 * What the estimate keeps of a message between its first dispatch on a carrier and its end there: enough to tell a
 * receipt of the first send, which times the path, from a receipt after a resend, which names no send.
 */
export interface ALOutboundLinkOpenMessage {
    /** The identity of the dispatch that opened it; an attempt of another identity is a resend. */
    readonly firstAttemptIdentity: string;
    /** The instant it was opened, which its age is counted from. */
    readonly openedAtMonotonicMs: number;
    /** Absent until a first-dispatch attempt settles `sent`. */
    readonly firstSentAtMonotonicMs: number | undefined;
    readonly deferredBeforeFirstSend: boolean;
    /** A resend ran, or a first send failed after its submission began: a receipt no longer times the first send. */
    readonly resent: boolean;
    /**
     * An RTC attempt of the first dispatch settled without sending, so its copy leaves at a later run. A settlement
     * does not say which copy went to which peer, so no peer's receipt of the message can be timed.
     */
    readonly copyLeftLate: boolean;
    readonly retransmissionCounted: boolean;
    readonly firstAttemptReceiptCounted: boolean;
    /** An acknowledgement of it has been stated, whatever it confirmed: a later one is not its first answer. */
    readonly answered: boolean;
    /** The peers a receipt of it has confirmed so far, each sampled once. */
    readonly confirmedPeerIds: readonly string[];
}

/** The settlement a receipt row states. */
export type ALOutboundLinkAcknowledgement = Extract<ALDeliverySettlement, { kind: 'acknowledgement'; }>;

/** The settlement of one attempt on one copy. */
export type ALOutboundLinkAttemptSettled = Extract<ALDeliverySettlement, { kind: 'attempt-settled'; }>;

export function createALOutboundLinkOpenMessage(
    firstAttemptIdentity: string,
    openedAtMonotonicMs: number
): ALOutboundLinkOpenMessage {
    return {
        firstAttemptIdentity,
        openedAtMonotonicMs,
        firstSentAtMonotonicMs: undefined,
        deferredBeforeFirstSend: false,
        resent: false,
        copyLeftLate: false,
        retransmissionCounted: false,
        firstAttemptReceiptCounted: false,
        answered: false,
        confirmedPeerIds: []
    };
}

/**
 * The message after an attempt of its first dispatch settled `not-ready` or `failed`, which its owner runs again
 * under the same identity. A failure after submission began may have let a copy leave, so a later receipt could
 * answer it and not the send that follows. Over RTC the copy that did not leave now leaves later than the others.
 */
export function computeALOutboundLinkOpenMessageAfterUnsentAttempt(
    open: ALOutboundLinkOpenMessage,
    settlement: ALOutboundLinkAttemptSettled
): ALOutboundLinkOpenMessage {
    return {
        ...open,
        resent: open.resent || (settlement.outcome === 'failed' && settlement.submissionAttempted),
        copyLeftLate: open.copyLeftLate || settlement.carrier === 'rtc'
    };
}

/** Whether the message was opened longer ago than the age bound, past which the estimate lets it go. */
export function isALOutboundLinkOpenMessageAged(
    open: ALOutboundLinkOpenMessage,
    atMonotonicMs: number,
    maxAgeMs: number
): boolean {
    return atMonotonicMs - open.openedAtMonotonicMs > maxAgeMs;
}

/**
 * The peers an acknowledgement confirms that no earlier one of the message did. Its lists are cumulative. The peers
 * a receipt row counts are its recipient list in every mode: under `hop` and `subtree` the row counts next hops and
 * states them as both its hop and its recipient list (`toALOutboundAcknowledgementFact`), under `receiver` and
 * `leader` it counts logical recipients.
 */
export function resolveALOutboundLinkNewlyConfirmedPeerIds(
    open: ALOutboundLinkOpenMessage,
    acknowledgement: ALOutboundLinkAcknowledgement
): readonly string[] {
    const known = new Set(open.confirmedPeerIds);
    return [...new Set(acknowledgement.confirmedRecipientPeerIds)].filter((peerId) => !known.has(peerId));
}

/**
 * Whether a settlement a carrier's runtime states ends a message's leg on that carrier, after which no receipt of it
 * is awaited there. The strategy's `carrier-fallback` and `attempts-exhausted` are stated behind the carriers' sinks
 * and never reach the estimate.
 */
export function isALOutboundLinkMessageEnd(settlement: ALDeliverySettlement): boolean {
    switch (settlement.kind) {
        case 'acknowledgement':
            return settlement.complete;
        case 'receipt-exhausted':
        case 'relay-rejected':
        case 'expired':
        case 'superseded':
        case 'cancelled':
            return true;
        default:
            return false;
    }
}
