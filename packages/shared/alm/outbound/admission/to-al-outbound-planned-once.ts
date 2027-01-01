import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALOutboundDispatchPlan } from '../al-outbound-message-runtime.ts';
import type { ALOutboundPlanner } from './al-outbound-admission-store.ts';

/** The plan the router already made for this message, so its admission does not plan it twice. */
export function toALOutboundPlannedOnce<TPrepared>(
    planned: ALMessage,
    plan: ALOutboundDispatchPlan<TPrepared>,
    planner: ALOutboundPlanner<TPrepared>
): ALOutboundPlanner<TPrepared> {
    return (msg, authority) => msg === planned && authority === undefined ? plan : planner(msg, authority);
}
