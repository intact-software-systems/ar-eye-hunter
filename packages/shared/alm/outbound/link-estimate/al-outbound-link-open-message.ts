import type { ALDeliverySettlement } from '../../delivery/al-delivery-lifecycle.ts';

/**
 * What the estimate keeps of a message between its first dispatch on a carrier and its end there: enough to tell a
 * receipt of the first send, which times the path, from a receipt after a resend, which names no send.
 */
export interface ALOutboundLinkOpenMessage {
    /** The identity of the dispatch that opened it; an attempt of another identity is a resend. */
    readonly firstAttemptIdentity: string;
    /** Absent until a first-dispatch attempt settles `sent`. */
    readonly firstSentAtMonotonicMs: number | undefined;
    readonly deferredBeforeFirstSend: boolean;
    /** A resend ran, or a first send failed after its submission began: a receipt no longer times the first send. */
    readonly resent: boolean;
    readonly retransmissionCounted: boolean;
    readonly firstAttemptReceiptCounted: boolean;
    /** The peers a receipt of it has confirmed so far, each sampled once. */
    readonly confirmedPeerIds: readonly string[];
}

type ALDeliveryAcknowledgement = Extract<ALDeliverySettlement, { kind: 'acknowledgement'; }>;

export function createALOutboundLinkOpenMessage(firstAttemptIdentity: string): ALOutboundLinkOpenMessage {
    return {
        firstAttemptIdentity,
        firstSentAtMonotonicMs: undefined,
        deferredBeforeFirstSend: false,
        resent: false,
        retransmissionCounted: false,
        firstAttemptReceiptCounted: false,
        confirmedPeerIds: []
    };
}

/**
 * The peers an acknowledgement confirms that no earlier one of the message did. Its lists are cumulative, and under
 * `hop` and `subtree` the peers that answer are next hops, under `receiver` and `leader` logical recipients.
 */
export function resolveALOutboundLinkNewlyConfirmedPeerIds(
    open: ALOutboundLinkOpenMessage,
    acknowledgement: ALDeliveryAcknowledgement
): readonly string[] {
    const confirmedPeerIds = acknowledgement.mode === 'hop' || acknowledgement.mode === 'subtree'
        ? acknowledgement.confirmedHopPeerIds
        : acknowledgement.confirmedRecipientPeerIds;
    const known = new Set(open.confirmedPeerIds);
    return [...new Set(confirmedPeerIds)].filter((peerId) => !known.has(peerId));
}

/** Whether a settlement ends a message's leg on its carrier, after which no receipt of it is awaited there. */
export function isALOutboundLinkMessageEnd(settlement: ALDeliverySettlement): boolean {
    switch (settlement.kind) {
        case 'acknowledgement':
            return settlement.complete;
        case 'receipt-exhausted':
        case 'relay-rejected':
        case 'carrier-fallback':
        case 'attempts-exhausted':
        case 'expired':
        case 'superseded':
        case 'cancelled':
            return true;
        default:
            return false;
    }
}
