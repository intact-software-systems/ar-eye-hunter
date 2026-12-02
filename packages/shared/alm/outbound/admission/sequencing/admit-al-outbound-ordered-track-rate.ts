import { isALControlTypeId } from '../../../../al-contracts/al-control-type-ids.ts';
import type { ALOutboundDispatchPlan } from '../../al-outbound-message-runtime.ts';
import { toALOrderedTrackRateKey, type ALOrderedTrackRate } from './al-ordered-track-rate.ts';

export interface AdmitALOutboundOrderedTrackRateInput<TPrepared> {
    readonly plan: ALOutboundDispatchPlan<TPrepared>;
    readonly orderedTrackRate: ALOrderedTrackRate | undefined;
    readonly nowMs: number;
}

/**
 * Charges a first admission its planner marked (`chargesOrderedTrackRate`) to its track's rate. A refused send becomes
 * the `capacity` drop on the memory lane with nothing to send and no sequence to take, so its admission writes nothing
 * and the track's next send takes the position it would have. A control, an unordered send and a dropping plan are
 * never charged.
 */
export function admitALOutboundOrderedTrackRate<TPrepared>(
    input: AdmitALOutboundOrderedTrackRateInput<TPrepared>
): ALOutboundDispatchPlan<TPrepared> {
    const { plan, orderedTrackRate } = input;
    // An unmarked plan's message is left unread: the lane validates whatever its planner returned.
    if (
        orderedTrackRate === undefined || plan.chargesOrderedTrackRate !== true || plan.dropReasonCode !== undefined ||
        isALControlTypeId(plan.msg.payload.typeId)
    ) {
        return plan;
    }
    const trackKey = toALOrderedTrackRateKey(plan.msg);
    if (trackKey === undefined) {
        return plan;
    }
    const charged = orderedTrackRate.charge({ msgId: plan.msg.id.msgId, trackKey, nowMs: input.nowMs });
    return charged.left === undefined ? plan : toOrderedTrackRateRefusedPlan(plan, charged.left);
}

function toOrderedTrackRateRefusedPlan<TPrepared>(
    plan: ALOutboundDispatchPlan<TPrepared>,
    refusal: ALOrderedTrackRate.Refusal
): ALOutboundDispatchPlan<TPrepared> {
    const { limits } = refusal;
    return {
        msg: plan.msg,
        dropReason: `The ordered track's rate refused the send (${refusal.limit}): ${limits.sendsPerSecond} sends a ` +
            `second on this track, burst ${limits.burst}; next in ${refusal.waitMs} ms.`,
        dropReasonCode: 'capacity',
        capacityLimit: refusal.limit,
        lane: 'volatile',
        preparedMessages: []
    };
}
