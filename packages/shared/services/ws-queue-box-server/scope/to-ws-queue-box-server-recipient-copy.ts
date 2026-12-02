import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { toALOrderingTrackKey } from '../../../al-contracts/al-runtime.ts';
import {
    computeALOrderingPriorSeqRecord
} from '../../../alm/outbound/admission/compute-al-ordering-prior-seq-record.ts';
import { Either } from '../../../resilience/Either.ts';

/** Why the server sends one recipient nothing: a later row of the track already moved it past this sequence. */
export interface WsQueueBoxServerCopySkip {
    readonly kind: 'below-position';
}

export interface ToWsQueueBoxServerRecipientCopyInput {
    readonly message: ALMessage;
    readonly recipientPeerId: string;
    /** Each recorded recipient's position as the row's first dequeue read it; `null` when no dequeue recorded one. */
    readonly sentPositions: Readonly<Record<string, number>> | null;
}

/**
 * The copy one recipient receives: never the origin's proof, since every server copy is the server's word (D519), nor
 * the origin's record and carrier prior, its word to the server alone. On a recorded track it carries the server's own
 * entry for that recipient in place of any record the frame came with, raised to the origin's stated prior: an RTC
 * frame the origin sent that recipient after the server's last copy is a gap it waits for, not an omission. A copy no
 * dequeue recorded (a live-only hand-over) carries no record at all, since without the server's position the origin's
 * prior alone could state a WS copy as omitted. A recipient whose position already passed the sequence is skipped;
 * one at the sequence is a retry, so it is sent again.
 */
export function toWsQueueBoxServerRecipientCopy(
    input: ToWsQueueBoxServerRecipientCopyInput
): Either<WsQueueBoxServerCopySkip, ALMessage> {
    const { recipientPeerId, sentPositions } = input;
    const { proof: _proof, ...message } = toWsQueueBoxServerForwardedMessage(input.message);
    const trackKey = toALOrderingTrackKey(message);
    const seq = message.ordering?.seq;
    if (sentPositions === null || trackKey === undefined || seq === undefined) {
        return Either.ofRight(toWsQueueBoxServerUnrecordedCopy(message));
    }
    const serverPriorSeq = sentPositions[recipientPeerId];
    if (serverPriorSeq !== undefined && serverPriorSeq > seq) {
        return Either.ofLeft({ kind: 'below-position' });
    }
    const priorSeqs = [serverPriorSeq, input.message.ordering?.originPriorSeqByRecipient?.[recipientPeerId]]
        .filter((priorSeq) => priorSeq !== undefined);
    const priorSeqByRecipient = computeALOrderingPriorSeqRecord({
        trackKey,
        seq,
        priorSeqByRecipient: priorSeqs.length === 0 ? {} : { [recipientPeerId]: Math.max(...priorSeqs) }
    });
    return Either.ofRight({ ...message, ordering: { ...message.ordering, priorSeqByRecipient } });
}

/** The frame without what its origin states to the server alone. */
function toWsQueueBoxServerForwardedMessage(message: ALMessage): ALMessage {
    if (message.ordering?.originPriorSeqByRecipient === undefined && message.ordering?.carrierPriorSeq === undefined) {
        return message;
    }
    const { originPriorSeqByRecipient: _record, carrierPriorSeq: _carrierPriorSeq, ...ordering } = message.ordering;
    return { ...message, ordering };
}

/** A copy the server recorded nothing for speaks for no entry, so it drops any record the frame came with. */
function toWsQueueBoxServerUnrecordedCopy(message: ALMessage): ALMessage {
    if (message.ordering?.priorSeqByRecipient === undefined) {
        return message;
    }
    const { priorSeqByRecipient: _record, ...ordering } = message.ordering;
    return { ...message, ordering };
}
