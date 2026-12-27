import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';

import type { EdgeTrialConfirmationSent } from '../edge-trial-contract.ts';

const CONTROL_ACK_TYPE = /^al\.control\.ack\./;

/** The confirmations in one frame; none in a frame of any other type. */
export function toConfirmationsSent(text: string, typeId: string, atMs: number): readonly EdgeTrialConfirmationSent[] {
    const message = CONTROL_ACK_TYPE.test(typeId) ? JSON.parse(text) as ALMessage : undefined;
    const control = message && parseALControlMessage(message);
    if (message === undefined || control?.type !== 'ack') {
        return [];
    }
    const { toPeerId, fromPeerId, ackedMsgId, logicalRecipientPeerId, status } = control.payload;
    return [{
        madeAtMs: message.id.ts,
        atMs,
        toSessionId: toPeerId,
        messageId: ackedMsgId,
        recipientSessionId: logicalRecipientPeerId,
        status,
        isOwn: fromPeerId === logicalRecipientPeerId,
        bytes: text.length
    }];
}
