import type { ALOutboundDispatchPlan } from '../../al-outbound-message-runtime.ts';
import { toALOrderedTrackRateTrackId, type ALOrderedTrackRate } from './al-ordered-track-rate.ts';

export interface AdmitALOutboundOrderedTrackRateInput<TPrepared> {
    readonly plan: ALOutboundDispatchPlan<TPrepared>;
    readonly orderedTrackRate: ALOrderedTrackRate | undefined;
    readonly nowMs: number;
}

/**
 * Charges a first admission its planner marked (`chargesOrderedTrackRate`) to its track's rate. A refused send becomes
 * the `capacity` drop on the memory lane with nothing to send and no sequence to take, so its admission writes nothing
 * and the track's next send takes the position it would have. Which sends are charged is the mark's decision
 * (`toALOutboundMintingPlan`): a control, an unordered send and a dropping plan are never marked.
 */
export function admitALOutboundOrderedTrackRate<TPrepared>(
    input: AdmitALOutboundOrderedTrackRateInput<TPrepared>
): ALOutboundDispatchPlan<TPrepared> {
    const { plan, orderedTrackRate } = input;
    // An unmarked plan's message is left unread: the lane validates whatever its planner returned.
    if (orderedTrackRate === undefined || plan.chargesOrderedTrackRate !== true) {
        return plan;
    }
    const trackKey = toALOrderedTrackRateTrackId(plan.msg);
    if (trackKey === undefined) {
        throw new Error(`Plan ${plan.msg.id.msgId} is marked chargesOrderedTrackRate but names no ordering key`);
    }
    const charged = orderedTrackRate.charge({ msgId: plan.msg.id.msgId, trackKey, nowMs: input.nowMs });
    return charged.left === undefined ? plan : toOrderedTrackRateRefusedPlan(plan, charged.left);
}

function toOrderedTrackRateRefusedPlan<TPrepared>(
    plan: ALOutboundDispatchPlan<TPrepared>,
    refusal: ALOrderedTrackRate.Refusal
): ALOutboundDispatchPlan<TPrepared> {
    return {
        msg: plan.msg,
        dropReason: describeOrderedTrackRateRefusal(refusal),
        dropReasonCode: 'capacity',
        capacityLimit: refusal.limit,
        lane: 'volatile',
        preparedMessages: []
    };
}

export function describeOrderedTrackRateRefusal(refusal: ALOrderedTrackRate.Refusal): string {
    const { limits } = refusal;
    return `The ordered track's rate refused the send (${refusal.limit}): ${limits.sendsPerSecond} sends a ` +
        `second on this track, burst ${limits.burst}; next in ${refusal.waitMs} ms.`;
}
