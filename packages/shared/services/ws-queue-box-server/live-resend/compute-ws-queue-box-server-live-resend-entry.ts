import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALQosEffectivePolicy } from '../../../al-contracts/al-policy.ts';
import { resolveALMessageExpireAtMs } from '../../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { isALLogicalReceiptMode } from '../../../al-contracts/validate-al-ack-support.ts';
import type { ALInboundMessageRuntime } from '../../../alm/inbound/al-inbound-message-runtime.ts';
import type { ALReceiptRecordRef } from '../../../alm/receipt-record/al-receipt-record-keys.ts';
import { Either } from '../../../resilience/Either.ts';
import { toWsQueueBoxServerRoomLessAddressee } from '../receipt/to-ws-queue-box-server-receipt-audience.ts';

/**
 * A client's send as the router first handed it on over the live path of a topic open to all room members, with a
 * live publication wired; the router decides those three facts before it builds this value.
 */
export interface WsQueueBoxServerFirstLivePublicationDto {
    /** The message as the router published it, its deadline already clamped to the delivery work's. */
    readonly message: ALMessage;
    readonly source: ALInboundMessageRuntime.Source | undefined;
    /** The principal the room authorizer admitted the sender as; undefined when it names none. */
    readonly senderPrincipalId: string | undefined;
    /** `transport-failed`: the notice's transport threw, so no process was told and nobody was written a copy. */
    readonly notice: 'published' | 'transport-failed';
}

/**
 * One scheduled resend: what it repairs, the send it names, when it is next due, and what it has left. `unconfirmed`
 * is a receipted room send, resent to the recipients its receipt has not counted. `unpublished` is a send whose first
 * notice the transport refused and that no receipt counts, published again to whom it was first published.
 */
export interface WsQueueBoxServerLiveResendEntry {
    readonly kind: 'unconfirmed' | 'unpublished';
    /** The send's reference, which is also its receipt's when the entry is `unconfirmed`. */
    readonly ref: ALReceiptRecordRef;
    /** The member a resend's sender is judged as (D1); undefined leaves a resend judged as the first hand-on is. */
    readonly senderPrincipalId: string | undefined;
    readonly dueAtMs: number;
    readonly intervalMs: number;
    readonly attemptsLeft: number;
    readonly deadlineAtMs: number;
}

/** The two `-too-long` refusals are the memory bound's; `not-covered` is a send the resend does not serve. */
export type WsQueueBoxServerLiveResendEntryRefusal = 'not-covered' | 'reference-too-long' | 'member-id-too-long';

/** D14: a sender may ask a longer wait or fewer resends, never a shorter wait or more. Both are the policy defaults. */
const WS_QUEUE_BOX_SERVER_LIVE_RESEND_MIN_INTERVAL_MS = 2_000;
const WS_QUEUE_BOX_SERVER_LIVE_RESEND_MAX_ATTEMPTS = 3;
/** The origin id and the message id together: a message id is the sender's own string, bounded only by the frame. */
const WS_QUEUE_BOX_SERVER_LIVE_RESEND_MAX_REFERENCE_LENGTH = 256;
/** A principal id the room authorizer names is a route id, at most 128 code units in the API's own validation. */
const WS_QUEUE_BOX_SERVER_LIVE_RESEND_MAX_MEMBER_ID_LENGTH = 128;

/**
 * The resend a first live publication at `publishedAtMs` is scheduled for, under the server's normalised policy for
 * its message: an at-least-once send from a WS client whose policy keeps a retry, and either a room send that asks a
 * logical receipt and keeps its own first-hop wait on, or any such send whose notice the transport refused (M7).
 */
export function computeWsQueueBoxServerLiveResendEntry(
    publication: WsQueueBoxServerFirstLivePublicationDto,
    effective: ALQosEffectivePolicy,
    publishedAtMs: number
): Either<WsQueueBoxServerLiveResendEntryRefusal, WsQueueBoxServerLiveResendEntry> {
    const { message, senderPrincipalId } = publication;
    const ref = { originPeerId: message.id.senderId, msgId: message.id.msgId };
    // A server topic's timeout is any number; the engine wakes on whole milliseconds only.
    const intervalMs = Math.ceil(
        Math.max(effective.ack.opts.timeoutMs, WS_QUEUE_BOX_SERVER_LIVE_RESEND_MIN_INTERVAL_MS)
    );
    const deadlineAtMs = resolveALMessageExpireAtMs(message, effective);
    const kind = resolveWsQueueBoxServerLiveResendKind(publication, effective);
    if (kind === undefined || deadlineAtMs === undefined || publishedAtMs + intervalMs >= deadlineAtMs) {
        return Either.ofLeft('not-covered');
    }
    if (ref.originPeerId.length + ref.msgId.length > WS_QUEUE_BOX_SERVER_LIVE_RESEND_MAX_REFERENCE_LENGTH) {
        return Either.ofLeft('reference-too-long');
    }
    if ((senderPrincipalId?.length ?? 0) > WS_QUEUE_BOX_SERVER_LIVE_RESEND_MAX_MEMBER_ID_LENGTH) {
        return Either.ofLeft('member-id-too-long');
    }
    return Either.ofRight({
        kind,
        ref,
        senderPrincipalId,
        dueAtMs: publishedAtMs + intervalMs,
        intervalMs,
        attemptsLeft: Math.min(effective.retry.opts.maxAttempts, WS_QUEUE_BOX_SERVER_LIVE_RESEND_MAX_ATTEMPTS),
        deadlineAtMs
    });
}

/**
 * A room send, and a unicast that names no room, that asks a logical receipt has one in the record, whatever its ACK
 * timeout, so it is resent for that receipt: always when nobody was written it, and after a published notice only
 * while it keeps its own first-hop wait on. A send no receipt counts, one that asks none or a broadcast with no room,
 * is published again only when nobody was written it.
 */
function resolveWsQueueBoxServerLiveResendKind(
    { message, source, notice }: WsQueueBoxServerFirstLivePublicationDto,
    effective: ALQosEffectivePolicy
): WsQueueBoxServerLiveResendEntry['kind'] | undefined {
    if (source?.kind !== 'ws-client' || !isRetriedByPolicy(effective)) {
        return undefined;
    }
    const receipted = isALLogicalReceiptMode(effective.ack.algo) &&
        (source.groupRecipientPeerIds !== undefined ||
            toWsQueueBoxServerRoomLessAddressee(message, source.peerId) !== undefined);
    if (notice === 'transport-failed') {
        return receipted ? 'unconfirmed' : 'unpublished';
    }
    return receipted && effective.ack.opts.timeoutMs > 0 ? 'unconfirmed' : undefined;
}

/**
 * The retry algorithm and retry count conditions, and the ACK timeout's above, are a WS client's own first-hop wait's
 * (`toWsQueueBoxClientFirstHopTrackingPlan`), written again here: that module is bundled for the browser, and its rule
 * also holds conditions only a client has.
 */
function isRetriedByPolicy(effective: ALQosEffectivePolicy): boolean {
    return effective.delivery.algo === 'at-least-once' && effective.retry.algo !== 'none' &&
        effective.retry.opts.maxAttempts > 0;
}
