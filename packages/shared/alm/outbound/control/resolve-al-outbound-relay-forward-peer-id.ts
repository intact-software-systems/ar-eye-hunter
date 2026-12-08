import type { ALPeerControlMessage } from '../../../al-contracts/al-control.ts';
import type { ALControlAdmissionRead } from '../compute-al-outbound-control-admission.ts';

/**
 * The relay whose forward record a row is: an owner that relays keeps a row another sender owns only for a copy it
 * forwarded, so that row names the owner's own peer. A row of the owner's own send, and every row of an owner that never
 * relays, names none.
 */
export function resolveALOutboundRelayForwardPeerId(
    senderId: string,
    relayPeerId: string | undefined
): string | undefined {
    return relayPeerId !== undefined && relayPeerId !== senderId ? relayPeerId : undefined;
}

/**
 * A child's answer to the copy a relay forwarded it, addressed to that relay: the relay's own forward row admits it as
 * the origin's row admits the copy's receipts, so the relay stops waiting on a child that answered and re-sends to one
 * that was not yet in sync. A NACK of any other reason, and an answer from a peer the copy was not forwarded to, stays
 * addressed to another owner.
 */
export function isALOutboundRelayChildControl(read: ALControlAdmissionRead): boolean {
    const { parsed } = read;
    return isRelayChildAnswer(parsed) && read.relayForwardPeerId !== undefined &&
        parsed.payload.toPeerId === read.relayForwardPeerId &&
        read.sent?.policy.ackTracking?.nextHopPeerIds.includes(parsed.payload.fromPeerId) === true;
}

/** What a relay's child answers a forwarded copy with that the relay's own row admits: an ACK, or not yet in sync. */
function isRelayChildAnswer(control: ALPeerControlMessage): boolean {
    return control.type === 'ack' || (control.type === 'nack' && control.payload.reason === 'not-yet-in-sync');
}
