import type { ALPeerControlMessage } from '../../../al-contracts/al-control.ts';
import type { ALOutboundPendingAckSnapshot } from '../../al-runtime-state-snapshots.ts';
import type { ALDeliveryReceiptExhaustion, ALDeliveryReceiptRefusal } from '../../delivery/al-delivery-failure.ts';
import type { ALOutboundSettlementFact } from '../al-outbound-message-runtime.ts';
import type { ALOutboundControlSource } from '../compute-al-outbound-control-admission.ts';
import { toALOutboundReceiptClasses, toALOutboundStandingRefusals } from './to-al-outbound-receipt-classes.ts';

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
        refusedPeerIds: classes.refusedPeerIds,
        unconfirmedPeerIds: classes.unconfirmedPeerIds,
        outsideAudiencePeerIds: classes.outsideAudiencePeerIds,
        ...exhaustion,
        detail
    };
}

/** A receipt that ended refused, naming every refusal that ended it in the order admitted. */
export function toALOutboundHopRefusedFact(
    receipt: ToALOutboundReceiptExhaustedFactInput['receipt'],
    refusals: readonly ALDeliveryReceiptRefusal[],
    traceId: string
): ALOutboundSettlementFact {
    return toALOutboundReceiptExhaustedFact({
        receipt,
        exhaustion: { cause: 'hop-refused', refusals },
        detail: toHopRefusedDetail(refusals),
        traceId
    });
}

/** `Hop a refused the message: expired.`, and for several `Hops a and c refused the message: a expired, c stale.` */
function toHopRefusedDetail(refusals: readonly ALDeliveryReceiptRefusal[]): string {
    if (refusals.length === 1) {
        return `Hop ${refusals[0]!.peerId} refused the message: ${refusals[0]!.reason}.`;
    }
    const peerIds = refusals.map((refusal) => refusal.peerId);
    const named = `${peerIds.slice(0, -1).join(', ')} and ${peerIds.at(-1)}`;
    const reasons = refusals.map((refusal) => `${refusal.peerId} ${refusal.reason}`).join(', ');
    return `Hops ${named} refused the message: ${reasons}.`;
}

/**
 * The refusals a control that ended an unconfirmed receipt names. The trusted server's terminal NACK names the server,
 * since it ends the whole send. Any other names every refusal the receipt holds, or, holding none (every recipient
 * outside the audience), the terminal NACK that removed it.
 */
export function toALOutboundEndingRefusals(
    arriving: Readonly<{ control: ALPeerControlMessage; source: ALOutboundControlSource; }>,
    receipt: ToALOutboundReceiptExhaustedFactInput['receipt']
): readonly ALDeliveryReceiptRefusal[] {
    const { control, source } = arriving;
    const removing = control.type === 'nack'
        ? [{ peerId: control.payload.fromPeerId, reason: control.payload.reason }]
        : [];
    const held = toALOutboundStandingRefusals(receipt);
    return source === 'trusted-server' || held.length === 0 ? removing : held;
}
