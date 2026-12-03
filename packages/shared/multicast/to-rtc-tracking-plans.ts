import type { ALMessage } from '../al-contracts/al-contract.ts';
import { resolveSupersedenceKey, type ALQosEffectivePolicy } from '../al-contracts/al-policy.ts';
import type {
    ALOutboundAckTrackingPlan,
    ALOutboundRepairTrackingPlan,
    ALOutboundRetryTrackingPlan,
    ALOutboundSupersedenceTrackingPlan
} from '../alm/outbound/al-outbound-message-runtime.ts';

/** The receipt an RTC dispatch tracks: the send's own ack algorithm, over the peers it expects. */
export function toRtcAckTrackingPlan(
    effective: ALQosEffectivePolicy,
    expectedPeerIds: readonly string[],
    expectedPeerIdsUpdate?: 'merge' | 'replace'
): ALOutboundAckTrackingPlan | undefined {
    if (effective.ack.algo === 'none') {
        return undefined;
    }

    const nextHopPeerIds = [...new Set(expectedPeerIds)];
    return {
        enabled: true,
        timeoutMs: effective.ack.opts.timeoutMs,
        maxAttempts: effective.retry.algo === 'none'
            ? 0
            : effective.retry.opts.maxAttempts,
        expectedPeerIds: nextHopPeerIds,
        expectedPeerIdsUpdate,
        nextHopPeerIds,
        mode: effective.ack.algo
    };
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
