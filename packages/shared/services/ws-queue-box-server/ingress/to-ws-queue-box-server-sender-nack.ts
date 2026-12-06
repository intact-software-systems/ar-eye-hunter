import { AL_MESSAGE_ENVELOPE_VERSION, type ALMessage } from '../../../al-contracts/al-contract.ts';
import { prepareALNackControlMessage, type ALNackPayload } from '../../../al-contracts/al-control.ts';
import type { ALMessageRejection } from '../../../al-contracts/al-message-persistence-validation.ts';
import type { Either } from '../../../resilience/Either.ts';

/** A NACK the server answers a sender's message with, from the server itself and to that sender only. */
export interface WsQueueBoxServerSenderNackInput {
    readonly serverPeerId: string;
    /** The message the NACK answers; its sender is the NACK's only recipient. */
    readonly message: ALMessage;
    readonly reason: ALNackPayload['reason'];
    /** The room view the server's authority read, when the reason is that view's; `undefined` otherwise. */
    readonly serverSnapshotVersion: number | undefined;
    readonly observedAtEpochMs: number;
    readonly controlMsgId: string;
}

/**
 * The one envelope of the server's advisory and capacity NACKs, so the two cannot drift: the server is the NACK's
 * sender and logical recipient, the message's sender its addressee and origin, and it carries no proof. A NACK whose
 * payload exceeds the control limits is a Left, as `prepareALNackControlMessage` answers it.
 */
export function toWsQueueBoxServerSenderNack(
    input: WsQueueBoxServerSenderNackInput
): Either<ALMessageRejection, ALMessage> {
    const { serverPeerId, message, observedAtEpochMs } = input;
    const payload: ALNackPayload = {
        fromPeerId: serverPeerId,
        toPeerId: message.id.senderId,
        logicalRecipientPeerId: serverPeerId,
        originPeerId: message.id.senderId,
        msgId: message.id.msgId,
        reason: input.reason,
        observedAtEpochMs,
        ...(input.serverSnapshotVersion === undefined ? {} : { serverSnapshotVersion: input.serverSnapshotVersion }),
        proof: null
    };
    return prepareALNackControlMessage(
        {
            v: AL_MESSAGE_ENVELOPE_VERSION,
            msgId: input.controlMsgId,
            senderId: serverPeerId,
            ts: observedAtEpochMs,
            traceId: message.id.traceId
        },
        payload
    );
}
