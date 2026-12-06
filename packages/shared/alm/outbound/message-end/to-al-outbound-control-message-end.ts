import type { ALOutboundAdmissionMutation } from '../admission/al-outbound-admission-mutations.ts';
import type { ALControlAdmissionCandidate } from '../compute-al-outbound-control-admission.ts';
import { resolveALOutboundRelayRejection } from '../control/resolve-al-outbound-relay-rejection.ts';
import { isALOutboundReceiptRefused } from '../control/to-al-outbound-receipt-classes.ts';
import { isALOutboundReceiptComplete } from '../transition-al-outbound-pending-ack.ts';

/**
 * The control commit's end of its message: a relay's refusal of the send, a receipt the control completed or left
 * owing nobody but refused peers, or an open receipt it removed is the terminal settlement the commit states. A
 * message already ended is ended once only.
 */
export function toALOutboundControlMessageEnd(
    candidate: Pick<ALControlAdmissionCandidate, 'read' | 'pending'>
): readonly ALOutboundAdmissionMutation[] {
    const { read } = candidate;
    const settles = resolveALOutboundRelayRejection(read) !== undefined || isALOutboundEndingReceiptWrite(candidate);
    return settles && read.sent !== undefined && !read.sent.ended
        ? [{ kind: 'end-sent-message', stored: read.sent }]
        : [];
}

/**
 * The control's receipt write ends its receipt: it removes an open one, or leaves it complete or owing nobody but
 * refused peers, the row kept as the final snapshot.
 */
export function isALOutboundEndingReceiptWrite(
    candidate: Pick<ALControlAdmissionCandidate, 'read' | 'pending'>
): boolean {
    const { read, pending } = candidate;
    return (pending.kind === 'remove' && read.pending !== undefined) ||
        (pending.kind === 'set' &&
            (isALOutboundReceiptComplete(pending.value) || isALOutboundReceiptRefused(pending.value)));
}
