import type { RallarBlackBoxTestCommand } from '../../../rallar-black-box-test-contracts.ts';

import { ASSERT_TIMEOUT_MS, toBudgetMs } from '../alm-conformance-budgets.ts';
import type { AlmConformanceCarrier } from '../alm-conformance-carriers.ts';
import type {
    AlmConformanceHopOrdering,
    AlmConformanceScenarioDefinition,
    AlmConformanceStepInput
} from '../alm-conformance-scenario-definition.ts';
import { toStatsCommand } from '../alm-conformance-session-commands.ts';
import { toCommandId } from '../alm-conformance-step-identities.ts';
import { toAlmCellArming } from './to-alm-cell-arming.ts';

/** A cell whose recipients receive a hop-ordered track and none gives a message up by design. */
export const HOP_ORDERED: AlmConformanceHopOrdering = { skipsOn: [] };

/** The stats read the cell body states last, which the guard compares with its own read before the cell's commands. */
const CLOSING_STATS = 'stats';
const SKIPPED_BEFORE = 'skipped-before';
const SKIPPED_FIELD = 'value.rallar.alm.ordering.skipped';

/**
 * A recipient of a hop-ordered cell is guarded, unless the cell gives a message up by design over `carrier`. A
 * page's skipped count lasts as long as its connect, which a chained family keeps from cell to cell, so the guard
 * compares two reads of the cell's own body, never the count alone.
 */
export function isAlmCellSkipGuarded(
    definition: Pick<AlmConformanceScenarioDefinition, 'hopOrdering'>,
    recipient: boolean,
    carrier: AlmConformanceCarrier
): boolean {
    return recipient && definition.hopOrdering !== undefined && !definition.hopOrdering.skipsOn.includes(carrier);
}

/**
 * The recipient's commands with its page's skipped count read first, after its arming run: what it subscribes before
 * another role's first send stays the run's own, and no sequence of the cell can be given up that soon.
 */
export function toSkipGuardedCommands(
    step: AlmConformanceStepInput,
    commands: readonly RallarBlackBoxTestCommand[]
): readonly RallarBlackBoxTestCommand[] {
    const { arming, rest } = toAlmCellArming(commands);
    return [...arming, toStatsCommand(step, SKIPPED_BEFORE), ...rest];
}

/** The count the cell's closing stats read is the one it read before its commands: the receiver gave nothing up. */
export function toSkipGuardAssertion(step: AlmConformanceStepInput): RallarBlackBoxTestCommand {
    return {
        kind: 'assert',
        commandId: toCommandId(step, 'assert-none-skipped'),
        source: `resultCache.${toCommandId(step, CLOSING_STATS)}.${SKIPPED_FIELD}`,
        operator: 'equals',
        comparisonSource: `resultCache.${toCommandId(step, SKIPPED_BEFORE)}.${SKIPPED_FIELD}`,
        timeoutMs: toBudgetMs(ASSERT_TIMEOUT_MS, step.input.deadlineMs)
    };
}
