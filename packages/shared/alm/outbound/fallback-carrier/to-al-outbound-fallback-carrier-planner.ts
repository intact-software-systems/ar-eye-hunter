import type { ALOutboundPlanner } from '../admission/al-outbound-admission-store.ts';
import type { ALOutboundDispatchPlan } from '../al-outbound-message-runtime.ts';

/**
 * How often a leg with a fallback resends for its receipt before it hands over. A second resend goes the way of the
 * first, and a relay that has finished the message passes neither on, while the other carrier can still reach whoever
 * is missing.
 */
const FALLBACK_LEG_MAX_RECEIPT_RESENDS = 1;

/**
 * The planner of a send that hands over to `fallbackCarrier` after admission (D56): every plan it makes states that
 * carrier, so each admission records it with the captured policy and a send a reload resumed still hands over (P4).
 * The leg's receipt gets a budget of its own; the message's `qos.retry` is untouched and still holds on the fallback.
 * A send with no fallback keeps `planner`.
 */
export function toALOutboundFallbackCarrierPlanner<TPrepared>(
    planner: ALOutboundPlanner<TPrepared>,
    fallbackCarrier: 'ws' | null
): ALOutboundPlanner<TPrepared> {
    return fallbackCarrier === null
        ? planner
        : (msg, authority) => toFallbackLegPlan(planner(msg, authority), fallbackCarrier);
}

function toFallbackLegPlan<TPrepared>(
    plan: ALOutboundDispatchPlan<TPrepared>,
    fallbackCarrier: 'ws'
): ALOutboundDispatchPlan<TPrepared> {
    const { ackTracking } = plan;
    return {
        ...plan,
        fallbackCarrier,
        ackTracking: ackTracking && {
            ...ackTracking,
            maxAttempts: Math.min(ackTracking.maxAttempts, FALLBACK_LEG_MAX_RECEIPT_RESENDS)
        }
    };
}
