import { Either } from '@shared/resilience/Either.ts';

import type {
    AlmSevereCondition,
    AlmSevereConditionName,
    AlmSevereEntryLimit
} from './create-alm-severe-conditions.ts';

export interface AlmSevereConditionRefusal {
    readonly conditionName: AlmSevereConditionName;
    readonly longestRoundTripMs: number;
    readonly maxRoundTripMs: number;
    readonly reason: string;
}

/**
 * The condition, when a page can connect within it or is meant not to; left when it is meant to be under the entry
 * limit and its longest round trip is not, so that a run would measure pages that cannot connect. It counts the
 * condition's own delay alone: it cannot see the delay a backlog behind a bandwidth cap adds.
 */
export function resolveAlmSevereConditionUnderEntryLimit(
    condition: AlmSevereCondition,
    entryLimit: AlmSevereEntryLimit
): Either<AlmSevereConditionRefusal, AlmSevereCondition> {
    const { maxRoundTripMs } = entryLimit;
    const longestRoundTripMs = 2 * condition.delayMs.value.longest;
    if (condition.name === 'past-the-limit' || longestRoundTripMs < maxRoundTripMs) {
        return Either.ofRight(condition);
    }
    return Either.ofLeft({
        conditionName: condition.name,
        longestRoundTripMs,
        maxRoundTripMs,
        reason: `the ${condition.name} condition has a longest round trip of ${longestRoundTripMs} ms, ` +
            `which is not under the ${maxRoundTripMs} ms a page can connect within`
    });
}
