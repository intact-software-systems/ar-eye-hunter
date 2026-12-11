import type { ALOutboundPendingAckSnapshot } from '../../al-runtime-state-snapshots.ts';
import type { ALOutboundRepairReadDto } from '../admission/al-outbound-admission-store.ts';
import { isALOutboundReceiptComplete } from '../transition-al-outbound-pending-ack.ts';

/**
 * Whether a receipt timer leaves the row as it stands, writing nothing: an incomplete row of a message whose terminal
 * commit kept it, or of one a newer message's admission settled superseded. The message deadline removes it.
 */
export function isALOutboundReceiptRowKept<TPrepared>(
    read: Pick<ALOutboundRepairReadDto<TPrepared>, 'storedMessage' | 'superseded'>,
    pending: ALOutboundPendingAckSnapshot
): boolean {
    return (read.storedMessage?.ended === true || read.superseded) && !isALOutboundReceiptComplete(pending);
}
