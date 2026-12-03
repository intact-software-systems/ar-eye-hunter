import type { ALNackPayload } from '../../../al-contracts/al-control.ts';
import { isALOwnWord } from '../../../al-contracts/receipt-proof/al-receipt-proof.ts';
import type { ALOutboundPendingAckSnapshot } from '../../al-runtime-state-stores.ts';
import { isALTerminalNackReason } from '../../delivery/is-al-terminal-nack-reason.ts';

/** Every expected peer of a receipt row in exactly one class; together they are its expected peers. */
export interface ALOutboundReceiptClasses {
    readonly confirmedPeerIds: readonly string[];
    /**
     * Neither acked nor outside the audience. A retry targets those of them no terminal NACK refused
     * (`toALOutboundOwedPeerIds`); a refused peer stays in this class, which the row alone states.
     */
    readonly unconfirmedPeerIds: readonly string[];
    /** Answered they are outside the audience and never confirmed: a confirmation outranks a later outside answer. */
    readonly outsideAudiencePeerIds: readonly string[];
}

type ALOutboundReceiptClassFields = Pick<
    ALOutboundPendingAckSnapshot,
    'expectedPeerIds' | 'ackedPeerIds' | 'outsideAudiencePeerIds'
>;

export function toALOutboundReceiptClasses(receipt: ALOutboundReceiptClassFields): ALOutboundReceiptClasses {
    const isAcked = (peerId: string) => receipt.ackedPeerIds.includes(peerId);
    const isOutside = (peerId: string) => receipt.outsideAudiencePeerIds.includes(peerId);
    return {
        confirmedPeerIds: receipt.expectedPeerIds.filter(isAcked),
        unconfirmedPeerIds: receipt.expectedPeerIds.filter((peerId) => !isAcked(peerId) && !isOutside(peerId)),
        outsideAudiencePeerIds: receipt.expectedPeerIds.filter((peerId) => !isAcked(peerId) && isOutside(peerId))
    };
}

/** Whether two snapshots of one receipt row hold the same peers confirmed and the same outside the audience. */
export function isSameALOutboundReceiptClasses(
    current: ALOutboundPendingAckSnapshot,
    next: ALOutboundPendingAckSnapshot
): boolean {
    const before = toALOutboundReceiptClasses(current);
    const after = toALOutboundReceiptClasses(next);
    return isSamePeerList(before.confirmedPeerIds, after.confirmedPeerIds) &&
        isSamePeerList(before.outsideAudiencePeerIds, after.outsideAudiencePeerIds);
}

/**
 * The unconfirmed peers a terminal NACK of the message's history refused: only a recipient's own word refuses it, since
 * no relay carries a terminal NACK, so one sent for another recipient refuses neither that recipient nor its sender. A
 * confirmation outranks a refusal, and a peer outside the audience or one the receipt does not count has no part to
 * refuse.
 */
export function toALOutboundRefusedPeerIds(
    receipt: ALOutboundReceiptClassFields,
    nacks: readonly ALNackPayload[]
): readonly string[] {
    const refusing = new Set(nacks.filter(isRefusal).map((nack) => nack.fromPeerId));
    return toALOutboundReceiptClasses(receipt).unconfirmedPeerIds.filter((peerId) => refusing.has(peerId));
}

/** The unconfirmed peers no terminal NACK refused: the peers the receipt still owes, and so the ones a retry targets. */
export function toALOutboundOwedPeerIds(
    receipt: ALOutboundReceiptClassFields,
    nacks: readonly ALNackPayload[]
): readonly string[] {
    const refused = toALOutboundRefusedPeerIds(receipt, nacks);
    return toALOutboundReceiptClasses(receipt).unconfirmedPeerIds.filter((peerId) => !refused.includes(peerId));
}

/**
 * The refusal that ends a receipt owing nobody but peers that refused: the last terminal NACK of the history that
 * speaks for one of them. A receipt that owes anyone, or that no peer refused, ends on none.
 */
export function resolveALOutboundReceiptEndingRefusal(
    receipt: ALOutboundReceiptClassFields,
    nacks: readonly ALNackPayload[]
): ALNackPayload | undefined {
    const refused = toALOutboundRefusedPeerIds(receipt, nacks);
    const owesAnyone = toALOutboundReceiptClasses(receipt).unconfirmedPeerIds.length > refused.length;
    if (refused.length === 0 || owesAnyone) {
        return undefined;
    }
    return nacks.findLast((nack) => isRefusal(nack) && refused.includes(nack.fromPeerId));
}

/** A terminal NACK in its recipient's own word. */
function isRefusal(nack: ALNackPayload): boolean {
    return isALTerminalNackReason(nack.reason) && isALOwnWord(nack);
}

function isSamePeerList(left: readonly string[], right: readonly string[]): boolean {
    return left.length === right.length && left.every((peerId, index) => peerId === right[index]);
}
