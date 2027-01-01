import type { ALMessage, ALMessageId } from '../al-contract.ts';
import { resolveALFrozenMulticastAudience, toALFrozenMulticastMessage } from '../al-frozen-multicast-audience.ts';
import { newALMessageId } from '../message-id/al-message-id.ts';

/** The id the message was first sent under: what a recipient knows it by, whichever copy reaches it first. */
export function toALFirstSentMsgId({ msgId, resendsMsgId }: Pick<ALMessageId, 'msgId' | 'resendsMsgId'>): string {
    return resendsMsgId ?? msgId;
}

/** The message as the application gets it: under the id it was first sent with. */
export function toALFirstSentMessage(message: ALMessage): ALMessage {
    const { resendsMsgId, ...id } = message.id;
    return resendsMsgId === undefined ? message : { ...message, id: { ...id, msgId: resendsMsgId } };
}

/** A new message with the payload and deadline of `message`, to `recipientPeerIds` of its frozen audience alone. */
export function toALNarrowResendMessage(message: ALMessage, recipientPeerIds: readonly string[]): ALMessage {
    const frozen = resolveALFrozenMulticastAudience(message.targets);
    if (frozen === undefined) {
        throw new TypeError(`Message ${message.id.msgId} has no frozen audience to resend it to a part of.`);
    }
    const { proof: _proof, diagnostics: _diagnostics, forwarding: _forwarding, ...unsent } = message;
    const id = { ...message.id, msgId: newALMessageId(message.id.senderId), resendsMsgId: message.id.msgId };
    return toALFrozenMulticastMessage({ ...unsent, id }, { ...frozen, recipientPeerIds });
}
