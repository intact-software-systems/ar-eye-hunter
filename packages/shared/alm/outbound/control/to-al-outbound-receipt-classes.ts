import type { ALNackPayload } from '../../../al-contracts/al-control.ts';
import type { ALReceiptMode } from '../../../al-contracts/al-policy.ts';
import { isALLogicalReceiptMode } from '../../../al-contracts/validate-al-ack-support.ts';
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

type ALOutboundRefusableReceipt = ALOutboundReceiptClassFields & Pick<ALOutboundPendingAckSnapshot, 'mode'>;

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
 * The peer a NACK speaks for in a receipt of this mode, the one the receipt counts: the logical recipient under
 * `receiver` and `leader`, the hop that sent it under `hop` and `subtree`.
 */
export function toALOutboundNackedPeerId(mode: ALReceiptMode, nack: ALNackPayload): string {
    return isALLogicalReceiptMode(mode) ? nack.logicalRecipientPeerId : nack.fromPeerId;
}

/**
 * The unconfirmed peers a terminal NACK of the message's history speaks for. A confirmation outranks a refusal, and a
 * peer outside the audience or one the receipt does not count has no part to refuse.
 */
export function toALOutboundRefusedPeerIds(
    receipt: ALOutboundRefusableReceipt,
    nacks: readonly ALNackPayload[]
): readonly string[] {
    const refusing = new Set(
        nacks.filter((nack) => isALTerminalNackReason(nack.reason))
            .map((nack) => toALOutboundNackedPeerId(receipt.mode, nack))
    );
    return toALOutboundReceiptClasses(receipt).unconfirmedPeerIds.filter((peerId) => refusing.has(peerId));
}

/** The unconfirmed peers no terminal NACK refused: the peers the receipt still owes, and so the ones a retry targets. */
export function toALOutboundOwedPeerIds(
    receipt: ALOutboundRefusableReceipt,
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
    receipt: ALOutboundRefusableReceipt,
    nacks: readonly ALNackPayload[]
): ALNackPayload | undefined {
    const refused = toALOutboundRefusedPeerIds(receipt, nacks);
    if (refused.length === 0 || toALOutboundOwedPeerIds(receipt, nacks).length > 0) {
        return undefined;
    }
    return nacks.findLast((nack) =>
        isALTerminalNackReason(nack.reason) && refused.includes(toALOutboundNackedPeerId(receipt.mode, nack))
    );
}

function isSamePeerList(left: readonly string[], right: readonly string[]): boolean {
    return left.length === right.length && left.every((peerId, index) => peerId === right[index]);
}
