import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { resolveALMessageExpireAtMs, type ALQosEffectivePolicy } from '../../../al-contracts/al-policy.ts';
import { isALLogicalReceiptMode } from '../../../al-contracts/validate-al-ack-support.ts';
import type { ALInboundMessageRuntime } from '../../../alm/inbound/al-inbound-message-runtime.ts';
import type { ALReceiptRecordRef } from '../../../alm/receipt-record/al-receipt-record-keys.ts';
import { Either } from '../../../resilience/Either.ts';

/**
 * A client's send as the router first handed it on over the live path of a topic open to all room members, with a
 * live publication wired; the router decides those three facts before it builds this value.
 */
export interface WsQueueBoxServerFirstLivePublicationDto {
    /** The message as the router published it, its deadline already clamped to the delivery work's. */
    readonly message: ALMessage;
    readonly source: ALInboundMessageRuntime.Source | undefined;
    readonly publishedAtMs: number;
}

/** One scheduled resend of a receipted send: the receipt it reads, when it is next due, and what it has left. */
export interface WsQueueBoxServerLiveResendEntry {
    readonly ref: ALReceiptRecordRef;
    readonly dueAtMs: number;
    readonly intervalMs: number;
    readonly attemptsLeft: number;
    readonly deadlineAtMs: number;
}

/** `reference-too-long` is a refusal the bound makes; `not-covered` is a send the resend does not serve. */
export type WsQueueBoxServerLiveResendEntryRefusal = 'not-covered' | 'reference-too-long';

/** D14: a sender may ask a longer wait or fewer resends, never a shorter wait or more. Both are the policy defaults. */
const WS_QUEUE_BOX_SERVER_LIVE_RESEND_MIN_INTERVAL_MS = 2_000;
const WS_QUEUE_BOX_SERVER_LIVE_RESEND_MAX_ATTEMPTS = 3;
/** The origin id and the message id together: a message id is the sender's own string, bounded only by the frame. */
const WS_QUEUE_BOX_SERVER_LIVE_RESEND_MAX_REFERENCE_LENGTH = 256;

/**
 * The resend a first live publication is scheduled for, under the server's normalised policy for its message: an
 * at-least-once room send from a WS client that asks a logical receipt and keeps its own first-hop wait on.
 */
export function computeWsQueueBoxServerLiveResendEntry(
    publication: WsQueueBoxServerFirstLivePublicationDto,
    effective: ALQosEffectivePolicy
): Either<WsQueueBoxServerLiveResendEntryRefusal, WsQueueBoxServerLiveResendEntry> {
    const { message, source, publishedAtMs } = publication;
    const ref = { originPeerId: message.id.senderId, msgId: message.id.msgId };
    // A server topic's timeout is any number; the engine wakes on whole milliseconds only.
    const intervalMs = Math.ceil(
        Math.max(effective.ack.opts.timeoutMs, WS_QUEUE_BOX_SERVER_LIVE_RESEND_MIN_INTERVAL_MS)
    );
    const deadlineAtMs = resolveALMessageExpireAtMs(message, effective);
    if (
        source?.kind !== 'ws-client' || source.groupRecipientPeerIds === undefined ||
        !isResentByPolicy(effective) || deadlineAtMs === undefined || publishedAtMs + intervalMs >= deadlineAtMs
    ) {
        return Either.ofLeft('not-covered');
    }
    if (ref.originPeerId.length + ref.msgId.length > WS_QUEUE_BOX_SERVER_LIVE_RESEND_MAX_REFERENCE_LENGTH) {
        return Either.ofLeft('reference-too-long');
    }
    return Either.ofRight({
        ref,
        dueAtMs: publishedAtMs + intervalMs,
        intervalMs,
        attemptsLeft: Math.min(effective.retry.opts.maxAttempts, WS_QUEUE_BOX_SERVER_LIVE_RESEND_MAX_ATTEMPTS),
        deadlineAtMs
    });
}

/**
 * The ACK timeout, retry algorithm and retry count conditions are a WS client's own first-hop wait's
 * (`toWsQueueBoxClientFirstHopTrackingPlan`), written again here: that module is bundled for the browser, and its rule
 * also holds conditions only a client has.
 */
function isResentByPolicy(effective: ALQosEffectivePolicy): boolean {
    return effective.delivery.algo === 'at-least-once' && isALLogicalReceiptMode(effective.ack.algo) &&
        effective.ack.opts.timeoutMs > 0 && effective.retry.algo !== 'none' && effective.retry.opts.maxAttempts > 0;
}
