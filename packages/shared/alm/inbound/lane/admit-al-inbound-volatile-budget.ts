import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { isALEdgeConfirmation } from '../../../al-contracts/audience-path/al-edge-delivery-type-ids.ts';
import type {
    ALVolatileSessionBudget,
    ALVolatileSessionUsage
} from '../../volatile-budget/al-volatile-session-budget.ts';
import { toALVolatileSessionAdmission } from '../../volatile-budget/to-al-volatile-session-admission.ts';
import type { ALInboundMessageRuntime } from '../al-inbound-message-runtime.ts';

export interface AdmitALInboundVolatileBudgetInput {
    readonly msg: ALMessage;
    readonly acceptance: ALInboundMessageRuntime.Acceptance | undefined;
    readonly budget: ALVolatileSessionBudget | undefined;
    readonly nowMs: number;
}

/** A confirmation of edge delivery counts as little as the receipts of a relay, which are controls and not asked here. */
export function admitALInboundVolatileBudget(
    input: AdmitALInboundVolatileBudgetInput
): ALVolatileSessionUsage | undefined {
    const kind = input.acceptance?.kind;
    if (
        input.budget === undefined || (kind !== 'admitted' && kind !== 'pending-admission') ||
        isALEdgeConfirmation(input.msg)
    ) {
        return undefined;
    }
    const admission = toALVolatileSessionAdmission(input.msg, input.nowMs);
    return admission === undefined ? undefined : input.budget.record(admission);
}
