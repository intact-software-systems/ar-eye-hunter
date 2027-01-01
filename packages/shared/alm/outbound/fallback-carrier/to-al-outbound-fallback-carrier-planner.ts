import type { ALOutboundPlanner } from '../admission/al-outbound-admission-store.ts';

/**
 * The planner of a send that hands over to `fallbackCarrier` after admission (D56): every plan it makes states that
 * carrier, so each admission records it with the captured policy and a send a reload resumed still hands over (P4).
 * A send with no fallback keeps `planner`.
 */
export function toALOutboundFallbackCarrierPlanner<TPrepared>(
    planner: ALOutboundPlanner<TPrepared>,
    fallbackCarrier: 'ws' | null
): ALOutboundPlanner<TPrepared> {
    return fallbackCarrier === null ? planner : (msg, authority) => ({ ...planner(msg, authority), fallbackCarrier });
}
