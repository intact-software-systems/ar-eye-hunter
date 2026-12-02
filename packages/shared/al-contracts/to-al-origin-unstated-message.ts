import type { ALMessage } from './al-contract.ts';

/** The message without the origin's word to the WS server (its record and carrier prior), which a WS leg states. */
export function toALOriginUnstatedMessage(message: ALMessage): ALMessage {
    if (message.ordering?.originPriorSeqByRecipient === undefined && message.ordering?.carrierPriorSeq === undefined) {
        return message;
    }
    const { originPriorSeqByRecipient: _record, carrierPriorSeq: _carrierPriorSeq, ...ordering } = message.ordering;
    return { ...message, ordering };
}
