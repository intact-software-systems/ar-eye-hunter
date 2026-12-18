import type { JsonValue } from '../../../../packages/shared-test/json-compare/compare-json-values.ts';
import { isJsonObject } from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-mixed-rtc-evidence.ts';

export function resolveRunnerState(
    status: JsonValue | undefined,
    jobs: JsonValue | undefined,
    shards: number
): 'completed' | 'ready' | 'pending' | 'malformed' {
    const queued = typeof status === 'string' && ['queued', 'waiting', 'requested', 'pending'].includes(status);
    if (!queued && status !== 'in_progress') {
        return 'malformed';
    }
    if (!Array.isArray(jobs)) {
        return queued && jobs === null ? 'pending' : 'malformed';
    }
    if (shards > 1 && !queued) {
        return resolveMatrixState(jobs, shards);
    }
    if (!jobs.every(isJsonObject)) {
        return 'malformed';
    }
    const steps = jobs.map((job) => job.steps === null && (queued || job.status === 'queued') ? [] : job.steps);
    if (!steps.every(Array.isArray)) {
        return 'malformed';
    }
    const allSteps = steps.flat();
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

function resolveMatrixState(
    jobs: readonly JsonValue[],
    shards: number
): 'ready' | 'pending' | 'completed' | 'malformed' {
    const seen = new Set<number>();
    let ready = 0;
    for (const job of jobs) {
        if (!isJsonObject(job) || typeof job.name !== 'string') {
            return 'malformed';
        }
        const match = /^Verify GitHub and Cloudflare RTC delivery \(([1-9][0-9]*)\)$/.exec(job.name);
        if (!match) {
            continue;
        }
        const index = Number(match[1]);
        if (index > shards || seen.has(index)) {
            return 'malformed';
        }
        seen.add(index);
        if (job.status === 'completed') {
            return 'completed';
        }
        if (job.status !== 'in_progress') {
            continue;
        }
        if (!Array.isArray(job.steps) || !job.steps.every(isJsonObject)) {
            return 'malformed';
        }
        if (job.steps.some((step) => step.name === 'Run the hosted RTC pair' && step.status === 'in_progress')) {
            ready++;
        }
    }
    return ready === shards ? 'ready' : 'pending';
}
