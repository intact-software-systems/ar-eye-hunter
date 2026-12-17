import type { ALInboundMessageReadDto } from '../al-inbound-admission-store.ts';
import { toALInboundMessageReference } from '../al-inbound-canonical-message.ts';
import { toALDeliveryCarrier } from '../al-inbound-source-validation.ts';
import type { ALInboundGapNackIntent } from '../gap-renewal/compute-al-inbound-gap-renewal.ts';
import {
    isALInboundRecipientReceiptIntent,
    resolveALInboundReceiptStanding
} from '../receipt-proof/is-al-inbound-recipient-receipt.ts';
import {
    isALSessionConversation,
    toALSessionArmedConversation,
    toALSessionGapTerms,
    type ALSessionGapAsk
} from './al-session-conversation.ts';

export interface ToALInboundArmedSessionReadInput {
    /** The admission's own gap NACK; absent when it planned none, and then its gaps ask nothing and only give up. */
    readonly gapNack: ALInboundGapNackIntent | undefined;
    readonly selfPeerId: string;
    /** The factor the admitting lane stretches every interval by. */
    readonly stretch: number;
}

/**
 * The admission's read with the gaps its arrival opened in the record it writes, under the terms of the copy that
 * revealed them: its carrier, its gap NACK's peer and signing as every later ask's, and the stretched times, drawn now
 * and stored, so two lanes never give one gap two deadlines. Unchanged where the arrival opened none.
 */
export function toALInboundArmedSessionRead(
    read: ALInboundMessageReadDto,
    input: ToALInboundArmedSessionReadInput
): ALInboundMessageReadDto {
    const { nextSnapshot, openedGaps } = read.orderingAcceptance;
    if (!isALSessionConversation(nextSnapshot) || openedGaps === undefined || openedGaps.length === 0) {
        return read;
    }
    const { gapNack } = input;
    const ask: ALSessionGapAsk | null = gapNack === undefined ? null : {
        message: toALInboundMessageReference(read.msg),
        toPeerId: gapNack.payload.toPeerId,
        traceId: read.msg.id.traceId,
        signsForRecipient: isALInboundRecipientReceiptIntent(
            gapNack,
            resolveALInboundReceiptStanding(read.msg, read.plan, input.selfPeerId)
        )
    };
    const terms = toALSessionGapTerms({
        carrier: gapNack?.carrier ?? toALDeliveryCarrier(read.source),
        ask,
        nowMs: read.nowMs,
        stretch: input.stretch
    });
    return {
        ...read,
        orderingAcceptance: {
            ...read.orderingAcceptance,
            nextSnapshot: toALSessionArmedConversation(nextSnapshot, openedGaps, terms),
            openedGaps: []
        }
    };
}
