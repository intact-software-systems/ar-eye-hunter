import type { ALOutboundDispatchPlan } from '../al-outbound-message-runtime.ts';
import type { ALOutboundRecipientWait } from './compute-al-outbound-recipient-waits.ts';

/**
 * A retry's plan without the copies whose every owed recipient has one waiting at its open channel already: a second
 * copy behind a full channel tells nobody more, and takes the room of what waits there. The plan itself when it loses none.
 */
export function toALOutboundUnqueuedRetryPlan<TPrepared>(
    plan: ALOutboundDispatchPlan<TPrepared>,
    waits: readonly ALOutboundRecipientWait[]
): ALOutboundDispatchPlan<TPrepared> {
    const served = plan.servedRecipientPeerIds;
    if (served === undefined || !waits.some(({ kind }) => kind === 'queued')) {
        return plan;
    }
    const kept = served.flatMap((servedPeerIds, index) => {
        const servedWaits = waits.filter(({ peerId }) => servedPeerIds.includes(peerId));
        return servedWaits.length > 0 && servedWaits.every(({ kind }) => kind === 'queued') ? [] : [index];
    });
    return {
        ...plan,
        preparedMessages: kept.map((index) => plan.preparedMessages[index]!),
        servedRecipientPeerIds: kept.map((index) => served[index]!)
    };
}
