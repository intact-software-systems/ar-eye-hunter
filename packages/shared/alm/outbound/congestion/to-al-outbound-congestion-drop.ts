import type { ALMessageHandlingPlan } from '../../../al-contracts/al-policy.ts';
import type { ALOutboundCongestionDrop } from '../al-outbound-message-runtime.ts';

/** The congestion decision behind a handling plan's `overloaded` or `congested` drop; `undefined` for every other plan. */
export function toALOutboundCongestionDrop(
    plan: Pick<ALMessageHandlingPlan, 'dropReasonCode' | 'congestion'>
): ALOutboundCongestionDrop | undefined {
    const { cause, priority } = plan.congestion;
    const congestionDropped = plan.dropReasonCode === 'overloaded' || plan.dropReasonCode === 'congested';
    return congestionDropped && cause !== undefined ? { cause, priority } : undefined;
}
