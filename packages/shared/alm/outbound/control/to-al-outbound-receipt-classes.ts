import type { ALNackPayload } from '../../../al-contracts/al-control.ts';
import { isALLogicalReceiptMode } from '../../../al-contracts/validate-al-ack-support.ts';
import type { ALOutboundPendingAckSnapshot } from '../../al-runtime-state-snapshots.ts';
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
 * The expected peers an outside-audience answer may still move outside: those the receipt still owes, and those that
 * refused it, since an outside answer outranks a refusal. A confirmed peer stays confirmed, and one outside stays so.
 * The explicit outside-audience NACK, a relayed NACK and the hop-end that stands for a `not-subscribed` NACK all ask
 * this one question.
 */
export function toALOutboundUnsettledPeerIds(receipt: ALOutboundReceiptPeers): readonly string[] {
    const classes = toALOutboundReceiptClasses(receipt);
    return [...classes.unconfirmedPeerIds, ...classes.refusedPeerIds];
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

/**
 * The peers a repair of the message routes nothing through: the row's standing refusals and, under `hop` and `subtree`,
 * whose row expects only the origin's own hops, every recipient the message's NACK history holds a terminal NACK for
 * that the row never counts acked, such as a recipient below a relay (D1126). A NACK names its recipient in
 * `logicalRecipientPeerId`: a relay that forwards it rewrites `fromPeerId` to itself, the hop the repair must still use.
 */
export function toALOutboundStandingRefusedPeerIds(
    receipt: ALOutboundPendingAckSnapshot | undefined,
    nacks: readonly ALNackPayload[]
): readonly string[] {
    if (receipt === undefined) {
        return [];
    }
    const refusedPeerIds = toALOutboundReceiptClasses(receipt).refusedPeerIds;
    if (isALLogicalReceiptMode(receipt.mode)) {
        return refusedPeerIds;
    }
    const historyRefusedPeerIds = nacks
        .filter((nack) =>
            isALTerminalNackReason(nack.reason) && !receipt.ackedPeerIds.includes(nack.logicalRecipientPeerId)
        )
        .map((nack) => nack.logicalRecipientPeerId);
    return [...new Set([...refusedPeerIds, ...historyRefusedPeerIds])];
}

/** The receipt owes nobody and somebody refused it: it ends, unconfirmed, as `hop-refused`. */
export function isALOutboundReceiptRefused(receipt: ALOutboundReceiptPeers): boolean {
    const classes = toALOutboundReceiptClasses(receipt);
    return classes.unconfirmedPeerIds.length === 0 && classes.refusedPeerIds.length > 0;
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

function isSamePeerList(left: readonly string[], right: readonly string[]): boolean {
    return left.length === right.length && left.every((peerId, index) => peerId === right[index]);
}
