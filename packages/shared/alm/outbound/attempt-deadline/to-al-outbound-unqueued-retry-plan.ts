import type { ALOutboundDispatchPlan, ALOutboundMessageRuntime } from '../al-outbound-message-runtime.ts';
import { isPendingALOutboundWork } from '../al-outbound-work-entry.ts';
import { toLeftAtMs, type ALOutboundHopCopy } from './compute-al-outbound-recipient-waits.ts';

export interface ToALOutboundUnqueuedRetryPlanInput<TPrepared> {
    readonly plan: ALOutboundDispatchPlan<TPrepared>;
    /** The message's copies of every attempt. */
    readonly copies: readonly ALOutboundHopCopy[];
    readonly hopChannels: ALOutboundMessageRuntime.HopChannels<TPrepared>;
    /** A copy that left after it may still be answered. */
    readonly answerableSinceMs: number;
}

/**
 * A retry's plan without the copies to a next hop that has one already: waiting at its open channel, or gone so shortly
 * ago that its answer is still due. A second one behind it tells nobody more, and takes the room of what waits there.
 */
export function toALOutboundUnqueuedRetryPlan<TPrepared>(
    { plan, copies, hopChannels, answerableSinceMs }: ToALOutboundUnqueuedRetryPlanInput<TPrepared>
): ALOutboundDispatchPlan<TPrepared> {
    const kept = plan.preparedMessages.flatMap((prepared, index) => {
        const hopPeerId = hopChannels.toHopPeerId(prepared);
        const isUnderWay = hopPeerId !== undefined && copies.some((copy) =>
            copy.hopPeerId === hopPeerId && (
                isPendingALOutboundWork(copy.row) && hopChannels.isChannelOpen(hopPeerId) ||
                toLeftAtMs(copy.row).some((leftAtMs) => leftAtMs > answerableSinceMs)
            )
        );
        return isUnderWay ? [] : [index];
    });
    return kept.length === plan.preparedMessages.length ? plan : {
        ...plan,
        preparedMessages: kept.map((index) => plan.preparedMessages[index]!),
        servedRecipientPeerIds: plan.servedRecipientPeerIds &&
            kept.map((index) => plan.servedRecipientPeerIds![index]!)
    };
}
