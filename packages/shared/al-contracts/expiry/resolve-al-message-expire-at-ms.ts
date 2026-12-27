import type { ALMessage } from '../al-contract.ts';
import type { ALQosEffectivePolicy } from '../al-policy.ts';
import { normalizeALQosPolicy } from '../normalize-al-qos-policy.ts';
import { toALMessageCreatedAtMs } from '../to-al-message-created-at-ms.ts';

export function resolveALMessageExpireAtMs(
    msg: ALMessage,
    effective?: ALQosEffectivePolicy
): number | undefined {
    const expiry = effective?.expiry ?? msg.qos?.expiry;
    const messageHops = msg.constraints?.ttlHops;
    const policyHops = expiry?.opts?.ttlHops;
    if ((messageHops !== undefined && messageHops <= 0) || (policyHops !== undefined && policyHops <= 0)) {
        return 0;
    }

    const candidates: number[] = [];
    if (msg.constraints?.expiresAtMs !== undefined) {
        candidates.push(msg.constraints.expiresAtMs);
    }
    if (expiry?.opts?.expiresAtMs !== undefined) {
        candidates.push(expiry.opts.expiresAtMs);
    }
    if (expiry?.algo === 'fresh-until' && expiry.opts?.maxStalenessMs !== undefined) {
        candidates.push(toALMessageCreatedAtMs(msg) + expiry.opts.maxStalenessMs);
    }

    return candidates.length === 0
        ? undefined
        : Math.min(...candidates);
}

/**
 * The deadline the stores judge: the message's expiry under its normalized policy, so an expiry option the request
 * leaves out (a `fresh-until` staleness) reads the default every carrier applies, not the constraint alone.
 */
export function resolveALMessageEffectiveExpireAtMs(msg: ALMessage): number | undefined {
    return resolveALMessageExpireAtMs(msg, normalizeALQosPolicy(msg).effective);
}
