import type { ALNackPayload } from '../../../al-contracts/al-control.ts';
import { isALOwnWord } from '../../../al-contracts/receipt-proof/al-receipt-proof.ts';
import type { ALOutboundPendingAckSnapshot } from '../../al-runtime-state-stores.ts';
import type { ALDeliveryReceiptRefusal } from '../../delivery/al-delivery-failure.ts';
import { isALTerminalNackReason } from '../../delivery/is-al-terminal-nack-reason.ts';

/** Every expected peer of a receipt row in exactly one class; together they are its expected peers. */
export interface ALOutboundReceiptClasses {
    readonly confirmedPeerIds: readonly string[];
    /** Refused the message in their own word and never confirmed or answered outside since, in the order admitted. */
    readonly refusedPeerIds: readonly string[];
    /** Neither acked, refused nor outside the audience: the peers the receipt still owes, which a retry targets. */
    readonly unconfirmedPeerIds: readonly string[];
    /** Answered they are outside the audience and never confirmed: a confirmation outranks a later outside answer. */
    readonly outsideAudiencePeerIds: readonly string[];
}

/** The fields that place a receipt row's expected peers in their classes. */
export type ALOutboundReceiptPeers = Pick<
    ALOutboundPendingAckSnapshot,
    'expectedPeerIds' | 'ackedPeerIds' | 'outsideAudiencePeerIds' | 'refusedPeers'
>;

export function toALOutboundReceiptClasses(receipt: ALOutboundReceiptPeers): ALOutboundReceiptClasses {
    const isAcked = (peerId: string) => receipt.ackedPeerIds.includes(peerId);
    const isOutside = (peerId: string) => receipt.outsideAudiencePeerIds.includes(peerId);
    const refusedPeerIds = toALOutboundStandingRefusals(receipt).map((refusal) => refusal.peerId);
    return {
        confirmedPeerIds: receipt.expectedPeerIds.filter(isAcked),
        refusedPeerIds,
        unconfirmedPeerIds: receipt.expectedPeerIds.filter((peerId) =>
            !isAcked(peerId) && !isOutside(peerId) && !refusedPeerIds.includes(peerId)
        ),
        outsideAudiencePeerIds: receipt.expectedPeerIds.filter((peerId) => !isAcked(peerId) && isOutside(peerId))
    };
}

/**
 * The row's refusals that still stand: each of an expected peer that is neither acked nor outside the audience, the
 * first of each peer. Every writer of the row keeps its refused list to these.
 */
export function toALOutboundStandingRefusals(
    receipt: ALOutboundReceiptPeers
): readonly ALDeliveryReceiptRefusal[] {
    return receipt.refusedPeers.filter((refusal, index) =>
        receipt.expectedPeerIds.includes(refusal.peerId) && !receipt.ackedPeerIds.includes(refusal.peerId) &&
        !receipt.outsideAudiencePeerIds.includes(refusal.peerId) &&
        receipt.refusedPeers.findIndex((entry) => entry.peerId === refusal.peerId) === index
    );
}

/** Whether two snapshots of one receipt row hold the same peers in each class but the owed one. */
export function isSameALOutboundReceiptClasses(
    current: ALOutboundPendingAckSnapshot,
    next: ALOutboundPendingAckSnapshot
): boolean {
    const before = toALOutboundReceiptClasses(current);
    const after = toALOutboundReceiptClasses(next);
    return isSamePeerList(before.confirmedPeerIds, after.confirmedPeerIds) &&
        isSamePeerList(before.refusedPeerIds, after.refusedPeerIds) &&
        isSamePeerList(before.outsideAudiencePeerIds, after.outsideAudiencePeerIds);
}

/**
 * The unconfirmed peers a terminal NACK of the message's history refused: only a recipient's own word refuses it, since
 * no relay carries a terminal NACK, so one sent for another recipient refuses neither that recipient nor its sender. A
 * confirmation outranks a refusal, and a peer outside the audience or one the receipt does not count has no part to
 * refuse.
 */
export function toALOutboundRefusedPeerIds(
    receipt: ALOutboundReceiptPeers,
    nacks: readonly ALNackPayload[]
): readonly string[] {
    const refusing = new Set(nacks.filter(isRefusal).map((nack) => nack.fromPeerId));
    return toALOutboundReceiptClasses(receipt).unconfirmedPeerIds.filter((peerId) => refusing.has(peerId));
}

/** The unconfirmed peers no terminal NACK refused: the peers the receipt still owes, and so the ones a retry targets. */
export function toALOutboundOwedPeerIds(
    receipt: ALOutboundReceiptPeers,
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
    receipt: ALOutboundReceiptPeers,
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
