import type { RallarBlackBoxTestAssertComparisonOperator } from '../../assert/is-assert-comparison.ts';
import type { RallarBlackBoxTestCommand } from '../../rallar-black-box-test-contracts.ts';

import { ASSERT_TIMEOUT_MS, toBudgetMs } from './alm-conformance-budgets.ts';
import type { AlmConformanceStepInput } from './alm-conformance-scenario-definition.ts';
import { toCommandId } from './alm-conformance-step-identities.ts';

interface AlmConformanceResultComparisonInput {
    readonly step: AlmConformanceStepInput;
    readonly name: string;
    readonly resultName: string;
    readonly field: string;
    readonly operator: Exclude<RallarBlackBoxTestAssertComparisonOperator, 'sameUniqueStringSet'>;
    /** The result `comparedField` is read from; absent, the same result. */
    readonly comparedResultName?: string;
    readonly comparedField: string;
}

export function toResultComparisonAssertion(
    { step, name, resultName, field, operator, comparedResultName, comparedField }: AlmConformanceResultComparisonInput
): RallarBlackBoxTestCommand {
    const toResultPath = (cachedName: string) => `resultCache.${toCommandId(step, cachedName)}.value`;
    return {
        kind: 'assert',
        commandId: toCommandId(step, name),
        source: `${toResultPath(resultName)}.${field}`,
        operator,
        comparisonSource: `${toResultPath(comparedResultName ?? resultName)}.${comparedField}`,
        timeoutMs: toBudgetMs(ASSERT_TIMEOUT_MS, step.input.deadlineMs)
    };
}
