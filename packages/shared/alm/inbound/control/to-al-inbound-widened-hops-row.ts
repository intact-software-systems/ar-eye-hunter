import type { ALAckStatus, ALPendingAckSnapshot } from '../../../al-contracts/al-control.ts';
import { resolveALMessageExpireAtMs } from '../../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { isALLogicalReceiptMode } from '../../../al-contracts/validate-al-ack-support.ts';
import { isALCountedRecipient } from '../../delivery/resolve-al-counted-recipient-peer-ids.ts';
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
 * on: the parent's resend widens the row to them, so the retried copy reaches them and the row admits their answers.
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
 * only for the copy of the peer it first admitted the message from, and only when the receipt does not count it, since
 * a counted recipient already confirmed itself with its own ACK. The row ends with the status that own ACK states.
 * Undefined when the resend names no such hop.
 */
export function toALInboundOpenedHopsRow(
    read: ALInboundMessageReadDto,
    ownAckStatus: ALAckStatus,
    selfPeerId: string
): ALPendingAckSnapshot | undefined {
    return isALInboundCopyFromFirstAdmissionPeer(read) &&
            !isALCountedRecipient(read.msg, read.plan.ack.algo, selfPeerId)
        ? toLatePlacedHopsRow(read, undefined, ownAckStatus)
        : undefined;
}

function toLatePlacedHopsRow(
    read: ALInboundMessageReadDto,
    current: ALPendingAckSnapshot | undefined,
    status: ALAckStatus
): ALPendingAckSnapshot | undefined {
    const added = read.retriedCopyNextHopPeerIds.filter((peerId) =>
        peerId !== read.fromPeerId && current?.expectedFromPeerIds.includes(peerId) !== true
    );
    if (!isALLogicalReceiptMode(read.plan.ack.algo) || added.length === 0) {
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
