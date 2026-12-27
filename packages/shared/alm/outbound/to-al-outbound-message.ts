import type { ALMessage } from '../../al-contracts/al-contract.ts';
import type { ALQosEffectivePolicy } from '../../al-contracts/al-policy.ts';
import { resolveALMessageExpireAtMs } from '../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { toALMessageCreatedAtMs } from '../../al-contracts/expiry/to-al-message-created-at-ms.ts';

const AL_OUTBOUND_MESSAGE_LIFETIME_MS = 30_000;

/** The expiry an outbound message without its own gets: a fixed lifetime counted from the message's creation. */
export function computeALOutboundDefaultExpiresAtMs(msg: ALMessage): number {
    return toALMessageCreatedAtMs(msg) + AL_OUTBOUND_MESSAGE_LIFETIME_MS;
}

/** Captures selected expiry before transport copies are prepared; replay keeps the envelope bound. */
export function toALOutboundMessage(msg: ALMessage, effective: ALQosEffectivePolicy): ALMessage {
    const expiresAtMs = resolveALMessageExpireAtMs(msg, effective) ?? computeALOutboundDefaultExpiresAtMs(msg);
    return {
        ...msg,
        qos: { ...msg.qos, expiry: effective.expiry },
        constraints: { ...msg.constraints, expiresAtMs }
    };
}

/** A handover or re-plan preserves the origin's signed envelope while the carrier applies its own scheduling policy. */
export function toProofPreservingALOutboundMessage(msg: ALMessage, effective: ALQosEffectivePolicy): ALMessage {
    return msg.proof === undefined ? toALOutboundMessage(msg, effective) : msg;
}
