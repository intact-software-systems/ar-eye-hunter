import { execFile } from 'node:child_process';
import {
    lstat,
    mkdtemp,
    readFile,
    rm,
    writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import type { JsonValue } from '../../../packages/shared-test/json-compare/compare-json-values.ts';
import type { MixedFleet } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import {
    computeMixedQualification,
    type MixedQualification
} from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-qualification.ts';
import type { MixedRtcObservation } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-rtc-receipts.ts';
import { TryWithPolicy } from '../../../packages/shared/resilience/try-with-policy.ts';

import type { DispatchPlan } from './qualification-plan.ts';

export interface HostedEvidence {
    readonly id: string;
    readonly evidenceDirectory: string | undefined;
    readonly fleet: MixedFleet;
    readonly cloudflare: readonly MixedRtcObservation[];
    readonly signal: AbortSignal;
}

const execute = promisify(execFile);
const repo = 'intact-software-systems/ar-eye-hunter';
class PreparingRunner extends Error {}

export async function readBranchCommit(ref: string, signal: AbortSignal): Promise<string> {
    const response = await execute('gh', ['api', 'repos/' + repo + '/git/ref/heads/' + ref, '--jq', '.object.sha'], {
        signal,
        timeout: 15000
    });
    return response.stdout.trim();
}

export async function startWorkflow(
    { ref, qualification }: DispatchPlan,
    fleet: MixedFleet,
    signal: AbortSignal
): Promise<string | undefined> {
    signal.throwIfAborted();
    const run = await execute('gh', [
        'workflow',
        'run',
        'github-free-distributed-recipe.yml',
        '--repo',
        repo,
        '--ref',
        ref,
        '-f',
        fleet.total === 2 ? 'execution_mode=mixed-rtc-cli' : 'execution_mode=mixed-fleet-cli',
        '-f',
        'rollout_control_plane=false',
        '-f',
        'target_agent_count=' + fleet.total,
        '-f',
        'agents_per_job=' + fleet.roster.github.length,
        ...(qualification ? ['-f', 'run_id=' + qualification.commit] : [])
    ], { timeout: 30000 });
    return /^https:\/\/github\.com\/intact-software-systems\/ar-eye-hunter\/actions\/runs\/([1-9]\d{0,18})$/.exec(
        run.stdout.trim()
    )?.[1];
}

export async function waitForRunner(id: string, commit: string | undefined, signal: AbortSignal): Promise<boolean> {
    return TryWithPolicy.defaults().maxAttempts(100).maxElapsedMsecs(300000).retryIntervalMsecs(3000)
        .maxRetryIntervalMsecs(5000).retryIf((error) => error instanceof PreparingRunner && !signal.aborted)
        .run(() => readRunner(id, commit, signal));
}

async function readRunner(id: string, commit: string | undefined, signal: AbortSignal): Promise<boolean> {
    const run = await readRun(id, signal);
    if (run.status === 'completed' || run.attempt !== 1 || commit && run.headSha !== commit) {
        return false;
    }
    for (const job of run.jobs) {
        for (const step of job.steps) {
            if (
                run.status === 'in_progress' && step.name === 'Run the hosted RTC pair' && step.status === 'in_progress'
            ) {
                return true;
            }
        }
    }
    throw new PreparingRunner();
}

async function readRun(id: string, signal: AbortSignal) {
    const result = await execute('gh', [
        'run',
        'view',
        id,
        '--repo',
        repo,
        '--json',
        'status,attempt,jobs,headSha,conclusion'
    ], { signal, timeout: 15000 });
    return JSON.parse(result.stdout);
}

export async function watchWorkflow(id: string, commit: string | undefined, signal: AbortSignal): Promise<boolean> {
    const watched = await execute('gh', ['run', 'watch', id, '--repo', repo, '--exit-status', '--interval', '5'], {
        signal,
        timeout: 490000
    }).then(() => true, () => false);
    if (!commit) {
        return watched;
    }
    const run = await readRun(id, signal);
    return watched && run.status === 'completed' && run.conclusion === 'success' && run.headSha === commit &&
        run.attempt === 1;
}

export async function cancelWorkflow(id: string): Promise<boolean> {
    return execute('gh', ['run', 'cancel', id, '--repo', repo], { timeout: 10000 }).then(() => true, () => false);
}

export async function collectQualification(
    { id, fleet, cloudflare, signal, evidenceDirectory }: HostedEvidence
): Promise<MixedQualification | undefined> {
    const runId = 'mixed-' + id + '-1';
    if (evidenceDirectory && !await writeCloudflareEvidence(evidenceDirectory, runId, cloudflare)) {
        return undefined;
    }
    signal.throwIfAborted();
    const directory = await mkdtemp(join(tmpdir(), 'mixed-qualification-'));
    try {
        await execute('gh', ['run', 'download', id, '--repo', repo, '--name', runId, '--dir', directory], {
            signal,
            timeout: 30000
        });
        const outcome = await readArtifact(directory, 'outcome.json');
        const receipts = await readArtifact(directory, 'receipts.json');
        const ice = await readArtifact(directory, 'ice.json');
        return computeMixedQualification({ runId, fleet, outcome, receipts, ice, cloudflare });
    }
    finally {
        await rm(directory, { recursive: true, force: true });
    }
}

async function writeCloudflareEvidence(
    directory: string,
    runId: string,
    observations: readonly MixedRtcObservation[]
): Promise<boolean> {
    const destination = await lstat(directory);
    if (!destination.isDirectory() || (destination.mode & 0o777) !== 0o700) {
        return false;
    }
    const path = join(directory, runId + '.cloudflare.json');
    await writeFile(path, JSON.stringify({ runId, observations }), { flag: 'wx', mode: 0o600 });
    return true;
}

async function readArtifact(directory: string, name: string): Promise<JsonValue | undefined> {
    try {
        const bytes = await readFile(join(directory, name));
        return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    }
    catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
            return undefined;
        }
        return null;
    }
}
