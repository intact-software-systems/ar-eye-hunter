import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { resolveSupersedenceKey, type ALQosEffectivePolicy } from '../../../al-contracts/al-policy.ts';
import type {
    ALOutboundAckTrackingPlan,
    ALOutboundRepairTrackingPlan,
    ALOutboundRetryTrackingPlan,
    ALOutboundSupersedenceTrackingPlan
} from '../al-outbound-message-runtime.ts';

/** The receipt a dispatch tracks: the send's own ack algorithm, over the peers it expects. */
export function toALOutboundAckTrackingPlan(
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

export function toALOutboundRetryTrackingPlan(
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

export function toALOutboundRepairTrackingPlan(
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

export function toALOutboundSupersedenceTrackingPlan(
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
