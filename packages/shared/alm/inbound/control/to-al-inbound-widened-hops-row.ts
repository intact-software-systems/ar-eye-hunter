import type { ALAckStatus, ALPendingAckSnapshot } from '../../../al-contracts/al-control.ts';
import { resolveALMessageExpireAtMs } from '../../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { isALLogicalReceiptMode } from '../../../al-contracts/validate-al-ack-support.ts';
import type { ALInboundMessageReadDto } from '../al-inbound-admission-store.ts';
import { toALDeliveryCarrier } from '../al-inbound-source-validation.ts';
import { resolveALUpwardAudiencePeerIds, trackALPendingAckSnapshot } from '../transition-al-pending-ack.ts';

/** The copy comes from the peer, never the trusted server, that the message's first admission came from: its parent. */
export function isALInboundCopyFromFirstAdmissionPeer(read: ALInboundMessageReadDto): boolean {
    const parent = read.observations.messageOwner?.source;
    return parent !== undefined && parent.kind !== 'trusted-server' && parent.peerId === read.fromPeerId;
}

/**
 * Under a `receiver` or `leader` receipt the origin resends a message while a recipient stays unconfirmed (D1126). A
 * layout accepted since this relay first admitted it can name next hops for the resend that the relay row never waited
 * on: the parent's resend widens the row to them, so the retried copy reaches them and the row admits their answers. A
 * resend that also makes its sender the row's parent widens it the same way (D1161).
 * Undefined when the resend names no such hop.
 */
export function toALInboundWidenedHopsRow(
    read: ALInboundMessageReadDto,
    current: ALPendingAckSnapshot
): ALPendingAckSnapshot | undefined {
    return toLatePlacedHopsRow(read, current, current.status);
}

/**
 * The row a relay that keeps none opens for the hops the parent's resend names that it never forwarded to (D1126):
 * only for the copy of the peer it first admitted the message from, whether or not the receipt counts the relay itself
 * (D1161). The row ends with the status the relay's own ACK states. Undefined when the resend names no such hop.
 */
export function toALInboundOpenedHopsRow(
    read: ALInboundMessageReadDto,
    ownAckStatus: ALAckStatus
): ALPendingAckSnapshot | undefined {
    return isALInboundCopyFromFirstAdmissionPeer(read)
        ? toLatePlacedHopsRow(read, undefined, ownAckStatus)
        : undefined;
}

/**
 * A row that owes a hop needs the stored envelope its retried forward reads, and the volatile lane's sweep refuses to
 * run over one without it. That sweep may have released the envelope while no row owed a hop, so none is added then.
 */
function toLatePlacedHopsRow(
    read: ALInboundMessageReadDto,
    current: ALPendingAckSnapshot | undefined,
    status: ALAckStatus
): ALPendingAckSnapshot | undefined {
    const added = read.retriedCopyNextHopPeerIds.filter((peerId) =>
        peerId !== read.fromPeerId && current?.expectedFromPeerIds.includes(peerId) !== true
    );
    if (
        !isALLogicalReceiptMode(read.plan.ack.algo) || added.length === 0 ||
        read.observations.storedMessage?.retainUntilMs === undefined
    ) {
        return undefined;
    }
    return trackALPendingAckSnapshot({
        msgId: read.msg.id.msgId,
        current,
        toPeerId: read.fromPeerId,
        status,
        expectedFromPeerIds: added,
        localReady: current === undefined,
        expireAtTimestamp: current?.expireAtTimestamp ?? resolveALMessageExpireAtMs(read.msg, read.plan.effective),
        carrier: current?.carrier ?? toALDeliveryCarrier(read.source),
        upwardAudiencePeerIds: resolveALUpwardAudiencePeerIds(read.msg, read.plan.ack.algo)
    }).pending;
}
