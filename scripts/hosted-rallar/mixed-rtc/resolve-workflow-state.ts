import type { JsonValue } from '../../../packages/shared-test/json-compare/compare-json-values.ts';
import { isJsonObject } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-mixed-rtc-evidence.ts';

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

export function resolveWorkflowState(
    run: JsonValue,
    phase: WorkflowFailure['phase'],
    commit: string | undefined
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
    const state = resolveRunnerState(run.status, run.jobs);
    if (state === 'pending') {
        return 'pending';
    }
    return state === 'ready' ? undefined : { phase, reason: 'malformed', canCancel };
}

function resolveRunnerState(
    status: JsonValue | undefined,
    jobs: JsonValue | undefined
): 'ready' | 'pending' | 'malformed' {
    const queued = typeof status === 'string' && ['queued', 'waiting', 'requested', 'pending'].includes(status);
    if (!queued && status !== 'in_progress') {
        return 'malformed';
    }
    if (!Array.isArray(jobs)) {
        return queued && jobs === null ? 'pending' : 'malformed';
    }
    const steps = jobs.map((job) => isJsonObject(job) ? job.steps : undefined);
    if (!steps.every((list) => Array.isArray(list) || queued && list === null)) {
        return 'malformed';
    }
    const allSteps = steps.flatMap((list) => list ?? []);
    if (
        !allSteps.every(isJsonObject) ||
        !allSteps.every((step) => typeof step.name === 'string' && typeof step.status === 'string')
    ) {
        return 'malformed';
    }
    const ready = !queued &&
        allSteps.some((step) => step.name === 'Run the hosted RTC pair' && step.status === 'in_progress');
    return ready ? 'ready' : 'pending';
}
