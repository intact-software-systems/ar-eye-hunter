import { decodeALAckBundle } from '@shared/al-contracts/al-ack-bundle.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';

import type { EdgeTrialConfirmationSent } from '../edge-trial-contract.ts';

const CONTROL_ACK_TYPE = /^al\.control\.ack\./;

/** The confirmations in one frame, each with an equal share of its bytes; none in a frame of any other type. */
export function toConfirmationsSent(text: string, typeId: string, atMs: number): readonly EdgeTrialConfirmationSent[] {
    if (!CONTROL_ACK_TYPE.test(typeId)) {
        return [];
    }
    const frame = JSON.parse(text) as ALMessage;
    const acks = decodeALAckBundle(frame).right ?? [frame];
    return acks.flatMap((ack) => {
        const control = parseALControlMessage(ack);
        if (control?.type !== 'ack') {
            return [];
        }
        const { toPeerId, fromPeerId, ackedMsgId, logicalRecipientPeerId, status } = control.payload;
        return [{
            madeAtMs: ack.id.ts,
            atMs,
            toSessionId: toPeerId,
            messageId: ackedMsgId,
            recipientSessionId: logicalRecipientPeerId,
            status,
            isOwn: fromPeerId === logicalRecipientPeerId,
            bytes: text.length / acks.length
        }];
    });
}
