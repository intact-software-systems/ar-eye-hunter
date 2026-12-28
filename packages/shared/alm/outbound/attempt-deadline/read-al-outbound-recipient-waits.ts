import { isALLogicalReceiptMode } from '../../../al-contracts/validate-al-ack-support.ts';
import type { ALOutboundPendingAckSnapshot } from '../../al-runtime-state-snapshots.ts';
import type { ALOutboundAdmissionStore, ALOutboundRepairReadDto } from '../admission/al-outbound-admission-store.ts';
import type { ALOutboundDispatchPlan, ALOutboundMessageRuntime } from '../al-outbound-message-runtime.ts';
import { toALOutboundWorkKey } from '../al-outbound-work-entry.ts';
import { toALOutboundReceiptClasses } from '../control/to-al-outbound-receipt-classes.ts';
import {
    computeALOutboundRecipientWaits,
    type ALOutboundHopCopy,
    type ALOutboundPlannedHop,
    type ALOutboundRecipientWait
} from './compute-al-outbound-recipient-waits.ts';

export interface ReadALOutboundRecipientWaitsInput<TPrepared> {
    readonly read: Pick<ALOutboundRepairReadDto<TPrepared>, 'plan' | 'storedMessage'>;
    readonly pending: ALOutboundPendingAckSnapshot;
    /** Undefined on a carrier whose copies share one channel. */
    readonly hopChannels: ALOutboundMessageRuntime.HopChannels<TPrepared> | undefined;
}

/** The stored copies of a receipted message by next hop, and what they say of each recipient its receipt still owes. */
export interface ALOutboundRecipientWaits {
    readonly copies: readonly ALOutboundHopCopy[];
    readonly waits: readonly ALOutboundRecipientWait[];
}

/**
 * Undefined where the send rows do not say it: on a carrier without a channel for each hop, for a receipt that counts
 * next hops, for a relay's forward row, which has no plan of its own, and for a message without a frozen audience.
 */
export async function readALOutboundRecipientWaits<TPrepared>(
    admissionStore: Pick<ALOutboundAdmissionStore<TPrepared>, 'namespace' | 'readWork' | 'readWorkSnapshot'>,
    input: ReadALOutboundRecipientWaitsInput<TPrepared>
): Promise<ALOutboundRecipientWaits | undefined> {
    const { pending, hopChannels } = input;
    const { plan, storedMessage } = input.read;
    if (
        hopChannels === undefined || plan?.servedRecipientPeerIds === undefined || storedMessage === undefined ||
        !isALLogicalReceiptMode(pending.mode)
    ) {
        return undefined;
    }
    const copies = (await Promise.all(storedMessage.sendEffectIds.map(async (effectId) => {
        const row = await admissionStore.readWork(toALOutboundWorkKey(admissionStore.namespace, effectId));
        const payload = row && (await admissionStore.readWorkSnapshot(row, undefined)).payload;
        if (row === undefined || payload?.kind !== 'send-prepared') {
            return [];
        }
        const hopPeerId = hopChannels.toHopPeerId(payload.prepared);
        return hopPeerId === undefined ? [] : [{ row, hopPeerId, servedPeerIds: payload.servedRecipientPeerIds ?? [] }];
    }))).flat();
    const waits = computeALOutboundRecipientWaits({
        copies,
        plannedHops: toPlannedHops(plan, hopChannels),
        peerIds: toALOutboundReceiptClasses(pending).unconfirmedPeerIds
    });
    return { copies, waits };
}

function toPlannedHops<TPrepared>(
    plan: ALOutboundDispatchPlan<TPrepared>,
    { toHopPeerId, isChannelOpen }: ALOutboundMessageRuntime.HopChannels<TPrepared>
): readonly ALOutboundPlannedHop[] {
    return plan.preparedMessages.flatMap((prepared, index) => {
        const hopPeerId = toHopPeerId(prepared);
        return hopPeerId === undefined ? [] : [{
            hopPeerId,
            servedPeerIds: plan.servedRecipientPeerIds?.[index] ?? [],
            isOpen: isChannelOpen(hopPeerId)
        }];
    });
}
