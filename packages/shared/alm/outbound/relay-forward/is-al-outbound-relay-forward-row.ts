import type { ALPeerControlMessage } from '../../../al-contracts/al-control.ts';
import { isALOwnWord } from '../../../al-contracts/receipt-proof/al-receipt-proof.ts';
import type { ALControlAdmissionRead } from '../compute-al-outbound-control-admission.ts';

/**
 * Whether a row is a relay's forward record: an owner that relays keeps a row another sender owns only for a copy it
 * forwarded. A row of the owner's own send, and every row of an owner that never relays, is none.
 */
export function isALOutboundRelayForwardRow(senderId: string, relayPeerId: string | undefined): boolean {
    return relayPeerId !== undefined && relayPeerId !== senderId;
}

/**
 * A child's answer to the copy a relay forwarded it, addressed to that relay: the relay's own forward row admits it as
 * the origin's row admits the copy's receipts, so the relay stops waiting on a child that answered and re-sends to one
 * that was not yet in sync. The relay holds no proof material for a recipient below its child, and its row waits only
 * on the children themselves, so a child speaks only for itself here. A NACK of any other reason, an answer from a peer
 * the copy was not forwarded to, and a child's answer for another recipient stay addressed to another owner.
 */
export function isALOutboundRelayChildControl(read: ALControlAdmissionRead): boolean {
    const { parsed, sent, relayPeerId } = read;
    return sent !== undefined && isALOutboundRelayForwardRow(sent.reference.senderId, relayPeerId) &&
        isRelayChildAnswer(parsed) && isALOwnWord(parsed.payload) && parsed.payload.toPeerId === relayPeerId &&
        sent.policy.ackTracking?.nextHopPeerIds.includes(parsed.payload.fromPeerId) === true;
}

/** What a relay's child answers a forwarded copy with that the relay's own row admits: an ACK, or not yet in sync. */
function isRelayChildAnswer(
    control: ALPeerControlMessage
): control is Extract<ALPeerControlMessage, Readonly<{ type: 'ack' | 'nack'; }>> {
    return control.type === 'ack' || (control.type === 'nack' && control.payload.reason === 'not-yet-in-sync');
}
