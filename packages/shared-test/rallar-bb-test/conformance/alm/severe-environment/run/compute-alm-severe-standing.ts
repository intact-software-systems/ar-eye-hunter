import { createAlmSevereConditions, type AlmSevereEntryLimit } from '../create-alm-severe-conditions.ts';
import { resolveAlmSevereConditionUnderEntryLimit } from '../resolve-alm-severe-condition-under-entry-limit.ts';

export interface ComputeAlmSevereStandingInput {
    /** Of the run's build. */
    readonly entryLimit: AlmSevereEntryLimit;
    /** Whether a phase did not have the profile's own length. */
    readonly hasTrialPhases: boolean;
    readonly hasUncommittedChanges: boolean;
    /** As the API stated it. */
    readonly apiMode: string;
}

/** Whether a run's figures may be part of a baseline, or why they are a trial's. */
export type AlmSevereStanding =
    | Readonly<{ kind: 'trial'; reasons: readonly string[]; }>
    | Readonly<{ kind: 'may-be-baseline'; }>;

/**
 * Derived from the run and its build. A build whose entry limit refuses a condition of the profile cannot run the whole
 * profile, whichever condition this run had, so none of its runs is a baseline's.
 */
export function computeAlmSevereStanding(
    { entryLimit, hasTrialPhases, hasUncommittedChanges, apiMode }: ComputeAlmSevereStandingInput
): AlmSevereStanding {
    const reasons = [
        ...createAlmSevereConditions(entryLimit).flatMap((condition) => {
            const refusal = resolveAlmSevereConditionUnderEntryLimit(condition, entryLimit).left;
            return refusal === undefined ? [] : [`this build cannot run the whole profile: ${refusal.reason}`];
        }),
        ...(hasTrialPhases ? ['a phase of the run did not have the profile\'s own length'] : []),
        ...(apiMode === 'postgres' ? [] : [`the API ran on ${apiMode}, and the profile's runs on postgres`]),
        ...(hasUncommittedChanges ? ['the checkout held changes its commit does not'] : [])
    ];
    return reasons.length === 0 ? { kind: 'may-be-baseline' } : { kind: 'trial', reasons };
}
