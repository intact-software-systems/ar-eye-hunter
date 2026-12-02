import type { ALMessage, ALOrdering } from '../../../al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '../../../al-contracts/al-frozen-multicast-audience.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../../../al-contracts/al-message-resource-limits.ts';
import { resolveALOrderingPriorSeq } from '../../../al-contracts/al-runtime.ts';

export interface ToALOutboundOriginOrderingInput {
    /** The WS leg's copy at its first admission, its sequence fixed. */
    readonly msg: ALMessage;
    readonly seq: number;
    /** The recording carrier's sent position of each recipient it sent the track; empty for a handed-over envelope. */
    readonly recordedPositions: Readonly<Record<string, number>>;
    /** The sequences of the track this pair admitted before. */
    readonly carrierSeqs: readonly number[];
}

/**
 * The WS-leg copy's ordering with the origin's word to the server. A handed-over envelope carries the record its RTC
 * admission stamped, and that admission already moved its frozen recipients to the envelope's sequence, so each one's
 * prior is the one the record names. A fresh WS-leg send states the recording carrier's positions as they stand, all
 * below the sequence just minted. Past the collection limit the latest priors stay: a recipient left out is one the
 * origin says nothing about. The carrier prior is the highest sequence this pair admitted below the copy's.
 */
export function toALOutboundOriginOrdering(input: ToALOutboundOriginOrderingInput): ALOrdering {
    const { msg, seq } = input;
    const priorSeqs = msg.ordering?.priorSeqByRecipient === undefined
        ? input.recordedPositions
        : toALRecordedEnvelopePriorSeqs(msg);
    const originPriorSeqByRecipient = Object.fromEntries(
        Object.entries(priorSeqs)
            .filter(([, priorSeq]) => priorSeq < seq)
            .toSorted(([, left], [, right]) => right - left)
            .slice(0, AL_MESSAGE_RESOURCE_LIMITS.collectionEntries)
    );
    const carrierPriorSeq = Math.max(0, ...input.carrierSeqs.filter((carrierSeq) => carrierSeq < seq));
    return { ...msg.ordering, originPriorSeqByRecipient, carrierPriorSeq };
}

/** Each frozen recipient's prior as the envelope's record names it, `seq - 1` where the record lists it not. */
function toALRecordedEnvelopePriorSeqs(msg: ALMessage): Readonly<Record<string, number>> {
    const recipientPeerIds = resolveALFrozenMulticastAudience(msg.targets)?.recipientPeerIds ?? [];
    return Object.fromEntries(
        recipientPeerIds.flatMap((recipientPeerId) => {
            const priorSeq = resolveALOrderingPriorSeq(msg, recipientPeerId);
            return priorSeq === undefined ? [] : [[recipientPeerId, priorSeq]];
        })
    );
}
