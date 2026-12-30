import { AL_MESSAGE_ENVELOPE_VERSION, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';

import type { RallarServerWsRouter } from './rallar-server-ws-router.ts';

/** The server's own stamp on a NACK it answers a refused message with. */
interface RallarServerWsNackStamp {
    readonly serverPeerId: string;
    readonly nackMsgId: string;
    readonly observedAtEpochMs: number;
}

/** The NACK the server answers a refused message's origin with, naming the refusal's reason. */
export function toRallarServerWsRejectionNack(
    message: ALMessage,
    rejection: RallarServerWsRouter.Rejection,
    { serverPeerId, nackMsgId, observedAtEpochMs }: RallarServerWsNackStamp
): ALMessage {
    return newALNackControlMessage(
        {
            v: AL_MESSAGE_ENVELOPE_VERSION,
            msgId: nackMsgId,
            senderId: serverPeerId,
            ts: observedAtEpochMs,
            traceId: message.id.traceId
        },
        {
            fromPeerId: serverPeerId,
            toPeerId: message.id.senderId,
            logicalRecipientPeerId: serverPeerId,
            originPeerId: message.id.senderId,
            msgId: message.id.msgId,
            reason: rejection.reason,
            observedAtEpochMs,
            ...(rejection.serverSnapshotVersion === undefined
                ? {}
                : { serverSnapshotVersion: rejection.serverSnapshotVersion }),
            proof: null
        }
    );
}
