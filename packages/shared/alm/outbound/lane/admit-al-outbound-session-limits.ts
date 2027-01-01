import type { ALVolatileSessionBudget } from '../../volatile-budget/al-volatile-session-budget.ts';
import { admitALOutboundOrderedTrackRate } from '../admission/sequencing/admit-al-outbound-ordered-track-rate.ts';
import type { ALOrderedTrackRate } from '../admission/sequencing/al-ordered-track-rate.ts';
import type { ALOutboundDispatchPlan } from '../al-outbound-message-runtime.ts';
import { admitALOutboundVolatileBudget } from './admit-al-outbound-volatile-budget.ts';

export interface AdmitALOutboundSessionLimitsInput<TPrepared> {
    readonly plan: ALOutboundDispatchPlan<TPrepared>;
    readonly orderedTrackRate: ALOrderedTrackRate | undefined;
    /** The budget of the memory the plan goes to; undefined where nothing bounds it. */
    readonly volatileBudget: ALVolatileSessionBudget | undefined;
    readonly nowMs: number;
}

/** Charges the session's own send to its ordered track's rate, then to its memory; a refusal by the first is the answer. */
export function admitALOutboundSessionLimits<TPrepared>(
    { plan, orderedTrackRate, volatileBudget, nowMs }: AdmitALOutboundSessionLimitsInput<TPrepared>
): ALOutboundDispatchPlan<TPrepared> {
    const charged = admitALOutboundOrderedTrackRate({ plan, orderedTrackRate, nowMs });
    return admitALOutboundVolatileBudget({ plan: charged, budget: volatileBudget, nowMs });
}
