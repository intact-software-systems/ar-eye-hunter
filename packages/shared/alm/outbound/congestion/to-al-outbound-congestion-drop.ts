import type { ALCongestionCause, ALMessageHandlingPlan } from '../../../al-contracts/al-policy.ts';

/** The congestion decision behind a drop: its cause and the message's priority. */
export interface ALOutboundCongestionDrop {
    readonly cause: ALCongestionCause;
    readonly priority: number;
}

/** The congestion decision behind a handling plan's `overloaded` or `congested` drop; `undefined` for every other plan. */
export function toALOutboundCongestionDrop(
    plan: Pick<ALMessageHandlingPlan, 'dropReasonCode' | 'congestion'>
): ALOutboundCongestionDrop | undefined {
    const { cause, priority } = plan.congestion;
    const congestionDropped = plan.dropReasonCode === 'overloaded' || plan.dropReasonCode === 'congested';
    return congestionDropped && cause !== undefined ? { cause, priority } : undefined;
}
