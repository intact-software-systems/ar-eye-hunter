import type { ALOutboundPlanner } from '../admission/al-outbound-admission-store.ts';
import type { ALOutboundDispatchPlan } from '../al-outbound-message-runtime.ts';
import { FALLBACK_LEG_MAX_RECEIPT_RESENDS } from './fallback-leg-max-receipt-resends.ts';

/**
 * The planner of a send that hands over to `fallbackCarrier` after admission (D56): every plan it makes states that
 * carrier, so each admission records it with the captured policy and a send a reload resumed still hands over (P4).
 * A send with no fallback keeps `planner`.
 */
export function toALOutboundFallbackCarrierPlanner<TPrepared>(
    planner: ALOutboundPlanner<TPrepared>,
    fallbackCarrier: 'ws' | null
): ALOutboundPlanner<TPrepared> {
    return fallbackCarrier === null
        ? planner
        : (msg, authority) => toALOutboundFallbackLegPlan({ ...planner(msg, authority), fallbackCarrier });
}

/**
 * A plan of the leg that hands over, its receipt held to `FALLBACK_LEG_MAX_RECEIPT_RESENDS`. The message's `qos.retry`
 * is untouched and still holds on the fallback.
 */
export function toALOutboundFallbackLegPlan<TPrepared>(
    plan: ALOutboundDispatchPlan<TPrepared>
): ALOutboundDispatchPlan<TPrepared> {
    const { ackTracking } = plan;
    if (FALLBACK_LEG_MAX_RECEIPT_RESENDS === undefined || ackTracking === undefined) {
        return plan;
    }
    const maxAttempts = Math.min(ackTracking.maxAttempts, FALLBACK_LEG_MAX_RECEIPT_RESENDS);
    return { ...plan, ackTracking: { ...ackTracking, maxAttempts } };
}
