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
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';

import type { JsonValue } from '../../../packages/shared-test/json-compare/compare-json-values.ts';
import type { MixedFleet } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import {
    computeMixedQualification,
    type MixedQualification
} from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-qualification.ts';
import type { CloudflareCollection } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/qualification/decode-cloudflare-collection.ts';
import { TryWithExhaustedError, TryWithPolicy } from '../../../packages/shared/resilience/try-with-policy.ts';

import type { DispatchPlan } from './qualification-plan.ts';
import { resolveWorkflowState, type WorkflowFailure } from './resolve-workflow-state.ts';

export interface HostedEvidence {
    readonly id: string;
    readonly evidenceDirectory: string | undefined;
    readonly fleet: MixedFleet;
    readonly cloudflare: CloudflareCollection;
    readonly signal: AbortSignal;
}

interface RunCheck {
    readonly fleet: MixedFleet | undefined;
    readonly id: string;
    readonly commit: string | undefined;
    readonly signal: AbortSignal;
    readonly phase: WorkflowFailure['phase'];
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

export async function waitForRunner(
    { id, commit, fleet }: Pick<RunCheck, 'id' | 'commit' | 'fleet'>,
    parent: AbortSignal
): Promise<WorkflowFailure | undefined> {
    const signal = AbortSignal.any([parent, AbortSignal.timeout(300000)]);
    const policy = TryWithPolicy.defaults().maxAttempts(100).maxElapsedMsecs(300000).retryIntervalMsecs(3000)
        .maxRetryIntervalMsecs(5000).retryIf((error) => error instanceof PreparingRunner && !signal.aborted)
        .waitBeforeRetry(({ delayMsecs }) => wait(delayMsecs, undefined, { signal }));
    try {
        return await policy.run(() => readRun({ id, commit, fleet, signal, phase: 'runner' }));
    }
    catch {
        return { phase: 'runner', reason: 'timeout', canCancel: true };
    }
}

export async function watchWorkflow(
    id: string,
    commit: string | undefined,
    signal: AbortSignal
): Promise<WorkflowFailure | undefined> {
    const watched = await execute('gh', ['run', 'watch', id, '--repo', repo, '--exit-status', '--interval', '5'], {
        signal,
        timeout: 490000
    }).then(() => true, () => false);
    if (!commit || signal.aborted) {
        return watched ? undefined : { phase: 'watch', reason: 'watch', canCancel: true };
    }
    const failure = await readRun({ id, commit, fleet: undefined, signal, phase: 'watch' });
    return failure ?? (watched ? undefined : { phase: 'watch', reason: 'watch', canCancel: false });
}

async function readRun(check: RunCheck): Promise<WorkflowFailure | undefined> {
    const { id, phase, commit } = check;
    const signal = AbortSignal.any([check.signal, AbortSignal.timeout(15000)]);
    const args = ['run', 'view', id, '--repo', repo, '--json', 'status,attempt,jobs,headSha,conclusion'];
    let run: JsonValue;
    try {
        const result = await createGitHubRetryPolicy(signal).run(() => execute('gh', args, { signal }));
        run = JSON.parse(result.stdout);
    }
    catch (error) {
        if (signal.aborted && signal.reason?.name === 'TimeoutError') {
            return { phase, reason: 'timeout', canCancel: true };
        }
        if (error instanceof SyntaxError) {
            return { phase, reason: 'malformed', canCancel: true };
        }
        const cause = error instanceof TryWithExhaustedError ? error.cause : error;
        return {
            phase,
            canCancel: true,
            reason: cause instanceof Error && isTransientGitHubFailure(cause) ? 'unavailable' : 'read'
        };
    }
    const state = resolveWorkflowState(run, phase, { commit, fleet: check.fleet });
    if (state === 'pending') {
        throw new PreparingRunner();
    }
    return state;
}

function isTransientGitHubFailure(error: Error): boolean {
    return 'stderr' in error &&
        typeof error.stderr === 'string' && /\bHTTP (404|408|429|500|502|503|504)\b/.test(error.stderr);
}

function createGitHubRetryPolicy(signal: AbortSignal): TryWithPolicy {
    return TryWithPolicy.defaults().maxAttempts(3)
        .retryIf((error) => !signal.aborted && error instanceof Error && isTransientGitHubFailure(error))
        .waitBeforeRetry(({ delayMsecs }) => wait(delayMsecs, undefined, { signal }));
}

export async function cancelWorkflow(id: string): Promise<boolean> {
    const signal = AbortSignal.timeout(10000);
    return createGitHubRetryPolicy(signal).run(() => execute('gh', ['run', 'cancel', id, '--repo', repo], { signal }))
        .then(() => true, () => false);
}

export async function collectQualification(
    { id, fleet, cloudflare, signal, evidenceDirectory }: HostedEvidence
): Promise<MixedQualification | undefined> {
    const runId = 'mixed-' + id + '-1';
    if (
        cloudflare.runId !== runId ||
        (evidenceDirectory && !await writeCloudflareEvidence(evidenceDirectory, cloudflare))
    ) {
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
        return computeMixedQualification({ runId, fleet, outcome, receipts, ice, cloudflare: cloudflare.observations });
    }
    finally {
        await rm(directory, { recursive: true, force: true });
    }
}

async function writeCloudflareEvidence(
    directory: string,
    cloudflare: CloudflareCollection
): Promise<boolean> {
    const destination = await lstat(directory);
    if (!destination.isDirectory() || (destination.mode & 0o777) !== 0o700) {
        return false;
    }
    const path = join(directory, cloudflare.runId + '.cloudflare.json');
    await writeFile(path, JSON.stringify(cloudflare), { flag: 'wx', mode: 0o600 });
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
