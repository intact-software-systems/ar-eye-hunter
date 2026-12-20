import type { ALOutboundDispatchPlan } from '../../al-outbound-message-runtime.ts';
import { toALOrderedTrackRateCharge, type ALOrderedTrackRate } from './al-ordered-track-rate.ts';

export interface AdmitALOutboundOrderedTrackRateInput<TPrepared> {
    readonly plan: ALOutboundDispatchPlan<TPrepared>;
    readonly orderedTrackRate: ALOrderedTrackRate | undefined;
    readonly nowMs: number;
}

/**
 * Charges a first admission its planner marked (`chargesOrderedTrackRate`) to its track's rate and, for a room send,
 * to the page's bound on room tracks. A refused send becomes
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
    const charge = toALOrderedTrackRateCharge(plan.msg, input.nowMs);
    if (charge === undefined) {
        throw new Error(`Plan ${plan.msg.id.msgId} is marked chargesOrderedTrackRate but names no ordering key`);
    }
    const charged = orderedTrackRate.charge(charge);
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
    if (refusal.limit === 'room-tracks') {
        return `The page's ordered room conversations are at their bound (room-tracks): ${refusal.heldTracks} held of ` +
            `${limits.roomTracks}; a conversation stays held for its rows' hold (an hour by default) after its last ` +
            `send, or until that send's deadline if later.`;
    }
    return `The ordered track's rate refused the send (${refusal.limit}): ${limits.sendsPerSecond} sends a ` +
        `second on this track, burst ${limits.burst}; next in ${refusal.waitMs} ms.`;
}
