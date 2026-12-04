import type { ALMessage } from '../../al-contracts/al-contract.ts';
import {
    resolveALOutboundStoreDurability,
    resolveSupersedenceKey,
    type ALQosEffectivePolicy
} from '../../al-contracts/al-policy.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundRepairTrackingPlan,
    ALOutboundRetryTrackingPlan,
    ALOutboundSupersedenceTrackingPlan
} from '../../alm/outbound/al-outbound-message-runtime.ts';
import {
    toALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '../../alm/outbound/al-outbound-transport-message.ts';
import type { OverlayMulticastDispatchPlan } from '../overlay-multicast-contracts.ts';
import { toRtcAckTrackingPlan } from '../to-rtc-ack-tracking-plan.ts';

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
        ackTracking: toRtcAckTrackingPlan(effective, msg.forwarding.nextHopPeerIds),
        repairTracking: toRtcRepairTrackingPlan(effective),
        supersedenceTracking: toRtcSupersedenceTrackingPlan(effective, msg)
    };
}

export function toRtcPlannedOutboundDispatch(
    msg: ALMessage,
    plan: OverlayMulticastDispatchPlan
): ALOutboundDispatchPlan<ALOutboundTransportMessage> {
    return {
        dropReasonCode: undefined,
        lane: resolveALOutboundStoreDurability(plan.handlingPlan.effective.durability.algo),
        msg,
        preparedMessages: plan.transportMessages.map(toALOutboundTransportMessage),
        receiptNextHopPeerIds: plan.transportMessages.flatMap((message) => message.forwarding?.nextHopPeerIds ?? []),
        ackTracking: toRtcAckTrackingPlan(
            plan.handlingPlan.effective,
            plan.transportMessages
                .map((message) => message.forwarding?.nextHopPeerIds?.[0])
                .filter((peerId): peerId is string => peerId !== undefined)
        ),
        retryTracking: toRtcRetryTrackingPlan(plan.handlingPlan.effective),
        repairTracking: toRtcRepairTrackingPlan(plan.handlingPlan.effective),
        supersedenceTracking: toRtcSupersedenceTrackingPlan(
            plan.handlingPlan.effective,
            plan.transportMessages[0]
        )
    };
}

export function toRtcNoDispatchReason(plan: OverlayMulticastDispatchPlan): string {
    if (plan.handlingPlan.repair.enabled) {
        return `Repair requested via ${plan.handlingPlan.repair.algo} but not implemented in RTC multicast manager: ` +
            `${plan.handlingPlan.repair.reason ?? 'No reason provided'}`;
    }

    return 'Skipping RTC outbound dispatch without planned transport messages';
}

export function toRtcRetryTrackingPlan(
    effective: ALQosEffectivePolicy
): ALOutboundRetryTrackingPlan | undefined {
    if (effective.retry.algo === 'none') {
        return undefined;
    }

    return {
        enabled: true,
        maxAttempts: effective.retry.opts.maxAttempts
    };
}

export function toRtcRepairTrackingPlan(
    effective: ALQosEffectivePolicy
): ALOutboundRepairTrackingPlan | undefined {
    if (effective.repair.algo === 'none') {
        return undefined;
    }

    return {
        enabled: true,
        algo: effective.repair.algo,
        maxAttempts: effective.repair.opts.maxRepairs
    };
}

export function toRtcSupersedenceTrackingPlan(
    effective: ALQosEffectivePolicy,
    msg: ALMessage
): ALOutboundSupersedenceTrackingPlan | undefined {
    if (effective.supersedence.algo === 'none') {
        return undefined;
    }

    return {
        enabled: true,
        algo: effective.supersedence.algo,
        key: resolveSupersedenceKey(msg, effective),
        replacesMsgId: effective.supersedence.opts.replacesMsgId
    };
}
