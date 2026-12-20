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
    type ALSessionGap,
    type ALSessionGapAsk,
    type ALSessionGapTerms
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
 * and stored, so two lanes never give one gap two deadlines. A gap a copy without repair revealed that this copy's gap
 * NACK asks for takes the copy's terms, its give-up kept (`toALSessionAskedGap`). Unchanged where neither applies.
 */
export function toALInboundArmedSessionRead(
    read: ALInboundMessageReadDto,
    input: ToALInboundArmedSessionReadInput
): ALInboundMessageReadDto {
    const { nextSnapshot, openedGaps = [] } = read.orderingAcceptance;
    const { gapNack } = input;
    const asked = gapNack?.payload.ordering?.missingRanges ?? [];
    const unasked = (gap: ALSessionGap) =>
        gap.ask === null && asked.some((range) => range.from <= gap.to && gap.from <= range.to);
    if (!isALSessionConversation(nextSnapshot) || (openedGaps.length === 0 && !nextSnapshot.gaps.some(unasked))) {
        return read;
    }
    const ask: ALSessionGapAsk | null = gapNack === undefined ? null : {
        toPeerId: gapNack.payload.toPeerId,
        traceId: read.msg.id.traceId,
        signsForRecipient: isALInboundRecipientReceiptIntent(
            gapNack,
            resolveALInboundReceiptStanding(read.msg, read.plan, input.selfPeerId)
        )
    };
    const terms = toALSessionGapTerms({
        message: toALInboundMessageReference(read.msg),
        carrier: gapNack?.carrier ?? toALDeliveryCarrier(read.source),
        ask,
        nowMs: read.nowMs,
        stretch: input.stretch
    });
    const askedGaps = nextSnapshot.gaps.map((gap) => unasked(gap) ? toALSessionAskedGap(gap, terms, read.nowMs) : gap);
    return {
        ...read,
        orderingAcceptance: {
            ...read.orderingAcceptance,
            nextSnapshot: toALSessionArmedConversation({ ...nextSnapshot, gaps: askedGaps }, openedGaps, terms),
            openedGaps: []
        }
    };
}

/**
 * A gap a copy without repair revealed, asked for by a copy sent with repair held above it, under that copy's `terms`:
 * the copy's ask times moved so its give-up meets the gap's (each at opened + I·s_copy + G·(s_gap − s_copy), so before
 * the give-up), those after `nowMs`, when the copy's own gap NACK asks, and its give-up kept. A later copy neither moves
 * nor repeats its asks.
 */
export function toALSessionAskedGap(gap: ALSessionGap, terms: ALSessionGapTerms, nowMs: number): ALSessionGap {
    const giveUpAtMs = gap.dueAtMs[gap.dueAtMs.length - 1]!;
    const shiftMs = giveUpAtMs - terms.dueAtMs[terms.dueAtMs.length - 1]!;
    const asksAtMs = terms.dueAtMs.slice(0, -1).map((atMs) => atMs + shiftMs).filter((atMs) => atMs > nowMs);
    return { ...gap, ...terms, dueAtMs: [...asksAtMs, giveUpAtMs] };
}
