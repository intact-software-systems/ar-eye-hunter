import type { ALNackPayload } from '../../../al-contracts/al-control.ts';
import type { ALOutboundPendingAckSnapshot } from '../../al-runtime-state-stores.ts';
import type { ALDeliveryReceiptExhaustion } from '../../delivery/al-delivery-failure.ts';
import type { ALOutboundSettlementFact } from '../al-outbound-message-runtime.ts';
import type { ALControlHistory, ALOutboundControlSource } from '../compute-al-outbound-control-admission.ts';
import { resolveALOutboundReceiptEndingRefusal, toALOutboundReceiptClasses } from './to-al-outbound-receipt-classes.ts';

export interface ToALOutboundReceiptExhaustedFactInput {
    readonly receipt: Pick<
        ALOutboundPendingAckSnapshot,
        'msgId' | 'mode' | 'expectedPeerIds' | 'ackedPeerIds' | 'outsideAudiencePeerIds' | 'refusedPeers'
    >;
    readonly exhaustion: ALDeliveryReceiptExhaustion;
    readonly detail: string;
    /** The trace of the request whose commit ended the receipt. */
    readonly traceId: string;
}

/** A receipt that ended unconfirmed, in its row's own peer terms: next hops, or logical recipients under `receiver`. */
export function toALOutboundReceiptExhaustedFact(
    input: ToALOutboundReceiptExhaustedFactInput
): ALOutboundSettlementFact {
    const { receipt, exhaustion, detail } = input;
    const classes = toALOutboundReceiptClasses(receipt);
    return {
        kind: 'receipt-exhausted',
        msgId: receipt.msgId,
        traceId: input.traceId,
        mode: receipt.mode,
        confirmedPeerIds: classes.confirmedPeerIds,
        unconfirmedPeerIds: classes.unconfirmedPeerIds,
        outsideAudiencePeerIds: classes.outsideAudiencePeerIds,
        ...exhaustion,
        detail
    };
}

/** A receipt a hop's terminal NACK ended, naming that hop and its reason. */
export function toALOutboundHopRefusedFact(
    receipt: ToALOutboundReceiptExhaustedFactInput['receipt'],
    refusal: ALNackPayload,
    traceId: string
): ALOutboundSettlementFact {
    return toALOutboundReceiptExhaustedFact({
        receipt,
        exhaustion: { cause: 'hop-refused', hopPeerId: refusal.fromPeerId, nackReason: refusal.reason },
        detail: `Hop ${refusal.fromPeerId} refused the message: ${refusal.reason}.`,
        traceId
    });
}

/**
 * The refusal a terminal NACK that removed an unconfirmed receipt names. The trusted server's names the server, since it
 * ends the whole send. A peer's names the receipt's ending refusal when its history, which holds that NACK, has one: a
 * NACK that refuses nobody (a confirmed recipient's, or one not in its recipient's own word) is never that refusal. With
 * none (every recipient outside the audience), it names the arriving NACK.
 */
export function resolveALOutboundRemovingRefusal(
    arriving: Readonly<{ nack: ALNackPayload; source: ALOutboundControlSource; }>,
    receipt: ToALOutboundReceiptExhaustedFactInput['receipt'],
    history: ALControlHistory
): ALNackPayload {
    if (arriving.source === 'trusted-server' || history.kind !== 'nacks') {
        return arriving.nack;
    }
    return resolveALOutboundReceiptEndingRefusal(receipt, history.values) ?? arriving.nack;
}
