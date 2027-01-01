import { isALControlTypeId } from '../../../al-contracts/al-control-type-ids.ts';
import type { ALDeliveryAdmissionVerdict } from '../../delivery/al-delivery-lifecycle.ts';
import {
    AL_VOLATILE_SESSION_OWN_SHARE,
    type ALVolatileSessionBudget,
    type ALVolatileSessionLimit
} from '../../volatile-budget/al-volatile-session-budget.ts';
import { toALVolatileSessionAdmission } from '../../volatile-budget/to-al-volatile-session-admission.ts';
import { admitALOutboundOrderedTrackRate } from '../admission/sequencing/admit-al-outbound-ordered-track-rate.ts';
import type { ALOrderedTrackRate, ALOrderedTrackRateLimit } from '../admission/sequencing/al-ordered-track-rate.ts';
import type { ALOutboundDispatchPlan } from '../al-outbound-message-runtime.ts';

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

interface AdmitALOutboundVolatileBudgetInput<TPrepared> {
    readonly plan: ALOutboundDispatchPlan<TPrepared>;
    readonly budget: ALVolatileSessionBudget | undefined;
    readonly nowMs: number;
}

function admitALOutboundVolatileBudget<TPrepared>(
    input: AdmitALOutboundVolatileBudgetInput<TPrepared>
): ALOutboundDispatchPlan<TPrepared> {
    const { plan, budget } = input;
    if (
        budget === undefined || plan.dropReason !== undefined ||
        plan.dropReasonCode !== undefined ||
        isALControlTypeId(plan.msg.payload.typeId)
    ) {
        return plan;
    }
    const admission = toALVolatileSessionAdmission(plan.msg, input.nowMs);
    const admitted = admission === undefined ? undefined : budget.tryAdmit(admission);
    return admitted?.left === undefined ? plan : toCapacityRefusedPlan(plan, admitted.left);
}

function toCapacityRefusedPlan<TPrepared>(
    plan: ALOutboundDispatchPlan<TPrepared>,
    refusal: ALVolatileSessionBudget.Refusal
): ALOutboundDispatchPlan<TPrepared> {
    const { usage, own, limits } = refusal;
    return {
        ...plan,
        dropReason: `The session's volatile bound refused the send (${refusal.limit}): ${usage.admissions} of ` +
            `${limits.maxAdmissions} admissions, ${usage.bytes} of ${limits.maxBytes} bytes, of which its own sends ` +
            `hold ${own.admissions} admissions and ${own.bytes} bytes against a share of ` +
            `${AL_VOLATILE_SESSION_OWN_SHARE * 100}%, ${usage.tracks} of ${limits.maxTracks} tracks, a deadline at ` +
            `most ${limits.maxAgeMs} ms ahead.`,
        dropReasonCode: 'capacity',
        capacityLimit: refusal.limit,
        // The refusal prepares no copy, so it states no copy's served recipients either.
        preparedMessages: [],
        servedRecipientPeerIds: undefined
    };
}

/**
 * The refusal of a `capacity` drop: the volatile bound (D179) or the ordered track's rate (R1) it passed; a congestion
 * drop translated to `capacity` names no limit.
 */
export function toALCapacityRefusedVerdict(
    limit: ALVolatileSessionLimit | ALOrderedTrackRateLimit | undefined,
    detail: string
): ALDeliveryAdmissionVerdict {
    return limit === undefined
        ? { kind: 'refused', reason: 'capacity', detail }
        : { kind: 'refused', reason: 'capacity', limit, detail };
}
