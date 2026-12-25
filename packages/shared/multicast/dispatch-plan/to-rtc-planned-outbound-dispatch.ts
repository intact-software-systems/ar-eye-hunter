import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { resolveALOutboundStoreDurability, type ALQosEffectivePolicy } from '../../al-contracts/al-policy.ts';
import type { ALOutboundDispatchPlan } from '../../alm/outbound/al-outbound-message-runtime.ts';
import {
    toALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '../../alm/outbound/al-outbound-transport-message.ts';
import { toALOutboundCongestionDrop } from '../../alm/outbound/congestion/to-al-outbound-congestion-drop.ts';
import {
    toALOutboundAckTrackingPlan,
    toALOutboundRepairTrackingPlan,
    toALOutboundRetryTrackingPlan,
    toALOutboundSupersedenceTrackingPlan
} from '../../alm/outbound/tracking/to-al-outbound-tracking-plans.ts';
import type { OverlayMulticastDispatchPlan } from '../overlay-multicast-contracts.ts';
import { toALOutboundDropReasonCodeFromHandlingPlan } from '../to-al-outbound-drop-reason-code-from-handling-plan.ts';

export function toRtcUnaddressedDispatchPlan(
    msg: ALMessage,
    effective: ALQosEffectivePolicy
): ALOutboundDispatchPlan<ALOutboundTransportMessage> {
    if (!msg.forwarding?.nextHopPeerIds?.length) {
        return {
            dropReason: `Skipping RTC outbound message ${msg.id.msgId} without targets or next hop`,
            dropReasonCode: 'no-route',
            lane: 'volatile',
            msg,
            preparedMessages: []
        };
    }
    return {
        dropReasonCode: undefined,
        lane: resolveALOutboundStoreDurability(effective.durability.algo),
        msg,
        preparedMessages: [toALOutboundTransportMessage(msg)],
        ackTracking: toALOutboundAckTrackingPlan(effective, msg.forwarding.nextHopPeerIds),
        repairTracking: toALOutboundRepairTrackingPlan(effective),
        supersedenceTracking: toALOutboundSupersedenceTrackingPlan(effective, msg)
    };
}

export function toRtcCarrierGapHeldDispatchPlan(
    msg: ALMessage,
    effective: ALQosEffectivePolicy
): ALOutboundDispatchPlan<ALOutboundTransportMessage> {
    return {
        msg,
        lane: resolveALOutboundStoreDurability(effective.durability.algo),
        preparedMessages: [],
        dropReasonCode: undefined,
        ackTracking: toALOutboundAckTrackingPlan(effective, []),
        retryTracking: toALOutboundRetryTrackingPlan(effective),
        repairTracking: toALOutboundRepairTrackingPlan(effective),
        supersedenceTracking: toALOutboundSupersedenceTrackingPlan(effective, msg)
    };
}

/** The dispatch of an overlay plan: its copies, or why the plan drops the message or sends no copy of it. */
export function toRtcOutboundDispatch(
    msg: ALMessage,
    plan: OverlayMulticastDispatchPlan
): ALOutboundDispatchPlan<ALOutboundTransportMessage> {
    const { handlingPlan } = plan;
    if (handlingPlan.dropReason) {
        return {
            dropReason: `Skipping planned RTC dispatch: ${handlingPlan.dropReason}`,
            dropReasonCode: toALOutboundDropReasonCodeFromHandlingPlan(handlingPlan.dropReasonCode),
            congestionDrop: toALOutboundCongestionDrop(handlingPlan),
            lane: 'volatile',
            msg,
            preparedMessages: []
        };
    }
    if (plan.transportMessages.length === 0) {
        return {
            dropReason: toRtcNoDispatchReason(plan),
            // A repair request has a real (if unimplemented) route; only the no-transport default is routeless.
            dropReasonCode: handlingPlan.repair.enabled ? 'planner-drop' : 'no-route',
            lane: 'volatile',
            msg,
            preparedMessages: []
        };
    }
    return toRtcPlannedOutboundDispatch(msg, plan);
}

function toRtcPlannedOutboundDispatch(
    msg: ALMessage,
    plan: OverlayMulticastDispatchPlan
): ALOutboundDispatchPlan<ALOutboundTransportMessage> {
    return {
        dropReasonCode: undefined,
        lane: resolveALOutboundStoreDurability(plan.handlingPlan.effective.durability.algo),
        msg,
        preparedMessages: plan.transportMessages.map(toALOutboundTransportMessage),
        servedRecipientPeerIds: plan.servedRecipientPeerIds,
        receiptNextHopPeerIds: plan.transportMessages.flatMap((message) => message.forwarding?.nextHopPeerIds ?? []),
        ackTracking: toALOutboundAckTrackingPlan(
            plan.handlingPlan.effective,
            plan.transportMessages
                .map((message) => message.forwarding?.nextHopPeerIds?.[0])
                .filter((peerId): peerId is string => peerId !== undefined)
        ),
        retryTracking: toALOutboundRetryTrackingPlan(plan.handlingPlan.effective),
        repairTracking: toALOutboundRepairTrackingPlan(plan.handlingPlan.effective),
        supersedenceTracking: toALOutboundSupersedenceTrackingPlan(
            plan.handlingPlan.effective,
            plan.transportMessages[0]
        )
    };
}

function toRtcNoDispatchReason(plan: OverlayMulticastDispatchPlan): string {
    if (plan.handlingPlan.repair.enabled) {
        return `Repair requested via ${plan.handlingPlan.repair.algo} but not implemented in RTC multicast manager: ` +
            `${plan.handlingPlan.repair.reason ?? 'No reason provided'}`;
    }

    return 'Skipping RTC outbound dispatch without planned transport messages';
}
