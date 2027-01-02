import type { ALMessageHandlingPlan } from '../../../al-contracts/al-policy.ts';
import type { ALInboundMessageRuntime } from '../al-inbound-message-runtime.ts';

/** What ingress decided by the plan of a copy; `duplicateCause` says what knew the copy of a duplicate. */
export function toALInboundAdmissionAcceptance(
    plan: ALMessageHandlingPlan,
    duplicateCause: Extract<ALInboundMessageRuntime.Acceptance, { kind: 'duplicate'; }>['cause'] | undefined
): ALInboundMessageRuntime.Acceptance {
    if (plan.orderingRuntime.status === 'resync-required') {
        return { kind: 'resync-required' };
    }
    if (plan.dropReasonCode === 'duplicate') {
        if (duplicateCause === undefined) {
            throw new TypeError('An arrival planned as a duplicate names no duplicate cause');
        }
        return { kind: 'duplicate', cause: duplicateCause };
    }
    if (!plan.dropReason) {
        return { kind: 'admitted' };
    }
    return {
        kind: 'not-admitted',
        reason: plan.dropReason,
        ...(plan.dropReasonCode === undefined ? {} : { dropReasonCode: plan.dropReasonCode })
    };
}
