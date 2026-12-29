import { isDistributedRunTerminalState } from '@shared-test/rallar-bb-test/distributed/distributed-run-rollup.ts';

import type { ControlDistributedRunState, ControlRunState } from '../control-service-state.ts';
import { isCompletableControlRun } from '../run-completion/control-run-completion.ts';

const UNENDED_RUN_MAX_SILENCE_MS = 7 * 24 * 60 * 60_000;

export interface UnendedControlRunsInput {
    readonly runs: Iterable<ControlRunState>;
    readonly distributedRuns: Iterable<ControlDistributedRunState>;
    readonly nowEpochMs: number;
}

/**
 * The runs that never ended and gave no sign of life for 7 days. A run that has ended, archived or still to be, is
 * kept or removed by the number of runs instead.
 */
export function resolveUnendedControlRunIds(input: UnendedControlRunsInput): readonly string[] {
    const { nowEpochMs } = input;
    const distributedRuns = Array.from(input.distributedRuns);
    return Array.from(input.runs)
        .filter((run) =>
            run.completion === undefined &&
            Array.from(run.agents.values()).every((agent) => !agent.connected) &&
            !isCompletableControlRun({ run, distributedRuns, quietSinceEpochMs: nowEpochMs }) &&
            toLastSignOfLifeEpochMs(run, distributedRuns) <= nowEpochMs - UNENDED_RUN_MAX_SILENCE_MS
        )
        .map((run) => run.runId);
}

/** The last change of the run or of a distributed run on it, or the start that one of them still waits for. */
function toLastSignOfLifeEpochMs(run: ControlRunState, distributedRuns: readonly ControlDistributedRunState[]): number {
    const signs = distributedRuns
        .filter((distributedRun) => distributedRun.controlRunId === run.runId)
        .flatMap(({ manifest, state, updatedAtEpochMs }) =>
            manifest.startMode === 'scheduled' && !isDistributedRunTerminalState(state)
                ? [updatedAtEpochMs, manifest.startDeadlineEpochMs]
                : [updatedAtEpochMs]
        );
    return Math.max(run.updatedAtEpochMs, ...signs);
}
