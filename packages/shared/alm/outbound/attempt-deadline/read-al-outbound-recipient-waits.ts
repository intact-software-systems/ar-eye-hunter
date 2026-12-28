import { isALLogicalReceiptMode } from '../../../al-contracts/validate-al-ack-support.ts';
import type { ALOutboundPendingAckSnapshot } from '../../al-runtime-state-snapshots.ts';
import type { ALOutboundAdmissionStore, ALOutboundRepairReadDto } from '../admission/al-outbound-admission-store.ts';
import type { ALOutboundMessageRuntime } from '../al-outbound-message-runtime.ts';
import { toALOutboundWorkKey } from '../al-outbound-work-entry.ts';
import { toALOutboundReceiptClasses } from '../control/to-al-outbound-receipt-classes.ts';
import {
    computeALOutboundRecipientWaits,
    type ALOutboundRecipientCopy,
    type ALOutboundRecipientWait
} from './compute-al-outbound-recipient-waits.ts';

export interface ReadALOutboundRecipientWaitsInput<TPrepared> {
    readonly read: Pick<ALOutboundRepairReadDto<TPrepared>, 'plan' | 'storedMessage'>;
    readonly pending: ALOutboundPendingAckSnapshot;
    /** Undefined on a carrier whose copies share one channel. */
    readonly isQueuedCopyCarried: ALOutboundMessageRuntime.Dependencies<TPrepared>['isQueuedCopyCarried'];
}

/**
 * The wait of each recipient the receipt still owes. Undefined where no send row says it: on a carrier without a channel
 * for each hop, for a receipt that counts next hops, for a relay's forward row, which has no plan of its own, and for a
 * message without a frozen audience.
 */
export async function readALOutboundRecipientWaits<TPrepared>(
    admissionStore: Pick<ALOutboundAdmissionStore<TPrepared>, 'namespace' | 'readWork' | 'readWorkSnapshot'>,
    input: ReadALOutboundRecipientWaitsInput<TPrepared>
): Promise<readonly ALOutboundRecipientWait[] | undefined> {
    const { pending, isQueuedCopyCarried } = input;
    const { plan, storedMessage } = input.read;
    if (
        isQueuedCopyCarried === undefined || plan === undefined || storedMessage === undefined ||
        !isALLogicalReceiptMode(pending.mode)
    ) {
        return undefined;
    }
    const copies: ALOutboundRecipientCopy[] = [];
    for (const effectId of storedMessage.sendEffectIds) {
        const row = await admissionStore.readWork(toALOutboundWorkKey(admissionStore.namespace, effectId));
        const payload = row && (await admissionStore.readWorkSnapshot(row, undefined)).payload;
        if (row === undefined || payload?.kind !== 'send-prepared') {
            continue;
        }
        if (payload.servedRecipientPeerIds === null) {
            return undefined;
        }
        copies.push({
            row,
            servedPeerIds: payload.servedRecipientPeerIds,
            isCarried: isQueuedCopyCarried(payload.prepared, plan)
        });
    }
    return computeALOutboundRecipientWaits(copies, toALOutboundReceiptClasses(pending).unconfirmedPeerIds);
}
