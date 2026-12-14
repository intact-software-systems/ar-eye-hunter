import type { JsonValue } from '../../../packages/shared-test/json-compare/compare-json-values.ts';
import {
    computeGithubShardCount,
    type MixedFleet
} from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import { isJsonObject } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-mixed-rtc-evidence.ts';

import { resolveRunnerState } from './github-shards/resolve-runner-state.ts';

export interface WorkflowFailure {
    readonly phase: 'runner' | 'watch';
    readonly canCancel: boolean;
    readonly reason:
        | 'unavailable'
        | 'read'
        | 'malformed'
        | 'commit'
        | 'attempt'
        | 'completed'
        | 'timeout'
        | 'watch'
        | 'conclusion';
}

interface WorkflowPin {
    readonly commit: string | undefined;
    readonly fleet: MixedFleet | undefined;
}

export function resolveWorkflowState(
    run: JsonValue,
    phase: WorkflowFailure['phase'],
    { commit, fleet }: WorkflowPin
): 'pending' | WorkflowFailure | undefined {
    if (!isJsonObject(run)) {
        return { phase, reason: 'malformed', canCancel: true };
    }
    const canCancel = run.status !== 'completed';
    if (typeof run.attempt !== 'number' || !Number.isSafeInteger(run.attempt) || run.attempt < 1) {
        return { phase, reason: 'malformed', canCancel };
    }
    if (run.attempt !== 1) {
        return { phase, reason: 'attempt', canCancel: false };
    }
    if (commit && run.headSha !== commit) {
        return { phase, reason: 'commit', canCancel };
    }
    if (!canCancel) {
        if (phase === 'runner') {
            return { phase, reason: 'completed', canCancel };
        }
        return run.conclusion === 'success' ? undefined : { phase, reason: 'conclusion', canCancel };
    }
    if (phase === 'watch') {
        return { phase, reason: 'watch', canCancel };
    }
    const shards = fleet ? computeGithubShardCount(fleet.roster.github.length) : 1;
    const state = resolveRunnerState(run.status, run.jobs, shards);
    if (state === 'completed') {
        return { phase, reason: 'completed', canCancel };
    }
    if (state === 'pending') {
        return 'pending';
    }
    return state === 'ready' ? undefined : { phase, reason: 'malformed', canCancel };
}
