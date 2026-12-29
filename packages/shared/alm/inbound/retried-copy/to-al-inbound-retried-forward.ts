import { resolveALMessageExpireAtMs } from '../../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import type { ALInboundMessageReadDto } from '../al-inbound-admission-store.ts';
import { toALInboundMessageReference } from '../al-inbound-canonical-message.ts';
import type { ALInboundEffectIntent } from '../al-inbound-effect-intent.ts';
import { toALDeliveryCarrier } from '../al-inbound-source-validation.ts';

/** A retried forward reads the stored envelope, which the lane's sweep may have released while the owner row lives. */
export function toALInboundRetriedForward(
    read: ALInboundMessageReadDto,
    owedPeerIds: readonly string[],
    envelopeRetainUntilMs: number
): ALInboundEffectIntent {
    const { msg } = read;
    return {
        effectId: toALInboundRetriedEffectId(
            ['forward', msg.id.senderId, msg.id.msgId, read.fromPeerId].map(encodeURIComponent).join(':'),
            read.nowMs
        ),
        // It reads the first copy's envelope, so it ends no later than that, whatever deadline this copy names.
        expireAtTimestamp: Math.min(
            resolveALMessageExpireAtMs(msg, read.plan.effective) ?? envelopeRetainUntilMs,
            envelopeRetainUntilMs
        ),
        carrier: toALDeliveryCarrier(read.source),
        payload: {
            kind: 'forward-message',
            message: toALInboundMessageReference(msg),
            fromPeerId: read.fromPeerId,
            retryPeerIds: owedPeerIds
        }
    };
}

/** Each retried copy is its own arrival, so its work never collides with the rows the first copy wrote. */
export function toALInboundRetriedEffectId(effectId: string, nowMs: number): string {
    return `${effectId}:retried:${nowMs}`;
}
