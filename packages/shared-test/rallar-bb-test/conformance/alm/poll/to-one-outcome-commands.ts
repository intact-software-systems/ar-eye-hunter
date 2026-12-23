import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestLoopCommand
} from '../../../rallar-black-box-test-contracts.ts';

import { RESPONSE_MARGIN_MS } from '../alm-conformance-budgets.ts';
import { toResultAssertion } from '../alm-conformance-message-commands.ts';
import type { AlmConformanceStepInput } from '../alm-conformance-scenario-definition.ts';
import { toCommandId } from '../alm-conformance-step-identities.ts';
import { computeCommandsTimeoutMs } from '../cell/compute-commands-timeout-ms.ts';

/** One of several exclusive outcomes: its name and the claims that hold when it is the one that happened. */
export interface AlmConformanceOutcomeBranch {
    readonly name: string;
    readonly commands: readonly RallarBlackBoxTestCommand[];
}

/**
 * One branch: a loop of one iteration whose id names it and whose timeout covers its claims, and at least the response
 * margin, so a branch whose every claim reads at once still has the time to run them.
 */
type AlmConformanceOutcomeBranchLoop = RallarBlackBoxTestLoopCommand & {
    readonly commandId: string;
    readonly timeoutMs: number;
};

/**
 * Exclusive branches run side by side, each a loop of one iteration that stops at its first false claim, and the
 * assertion after them holds only when exactly one passed.
 */
export function toOneOutcomeCommands(
    step: AlmConformanceStepInput,
    name: string,
    inputs: readonly AlmConformanceOutcomeBranch[]
): readonly RallarBlackBoxTestCommand[] {
    const branches = inputs.map((branch) => toOutcomeBranchLoop(step, branch));
    return [
        {
            kind: 'parallel',
            commandId: toCommandId(step, `${name}s`),
            continueOnFailure: true,
            timeoutMs: Math.max(...branches.map((branch) => branch.timeoutMs)),
            groups: branches.map((branch) => ({ groupId: branch.commandId, commands: [branch] }))
        },
        toResultAssertion({
            step,
            name: `assert-one-${name}`,
            resultName: `${name}s`,
            field: 'failed',
            operator: 'equals',
            expected: branches.length - 1
        })
    ];
}

/** One branch as the loop that runs it: its claims one after another, stopped at the first false one. */
export function toOutcomeBranchLoop(
    step: AlmConformanceStepInput,
    { name, commands }: AlmConformanceOutcomeBranch
): AlmConformanceOutcomeBranchLoop {
    return {
        kind: 'loop',
        commandId: toCommandId(step, name),
        until: 'first-success',
        count: 1,
        timeoutMs: Math.max(computeCommandsTimeoutMs(commands, `${step.role}'s ${name}`), RESPONSE_MARGIN_MS),
        commands
    };
}
