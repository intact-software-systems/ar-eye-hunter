import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import type { JsonValue } from '../../../packages/shared-test/json-compare/compare-json-values.ts';
import {
    computeMixedFleet,
    type MixedFleet
} from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import { TryWithPolicy } from '../../../packages/shared/resilience/try-with-policy.ts';

import { createCloudflareLaunchScript } from './join-mixed-rtc-agent.ts';

const execute = promisify(execFile);
const cancellation = new AbortController();
process.once('SIGINT', () => cancellation.abort());
process.once('SIGTERM', () => cancellation.abort());
const signal = AbortSignal.any([cancellation.signal, AbortSignal.timeout(900000)]);
const [ref, github = '1', cloudflare = '1'] = process.argv.slice(2);
const qualification = process.argv.length === 4 && github === '--qualify-15';
const plan = qualification ? computeMixedFleet('15', '15') : computeMixedFleet(github, cloudflare);

class PreparingRunner extends Error {}

if (
    !plan || (!qualification && (plan.total === 30 || ![3, 5].includes(process.argv.length))) || !ref ||
    !process.env.CLOUDFLARE_ACCOUNT_ID
) {
    console.error(
        'Set CLOUDFLARE_ACCOUNT_ID and pass a trusted branch name followed optionally by GitHub and Cloudflare counts (1-5 each) or --qualify-15.'
    );
    process.exit(2);
}

try {
    console.log(JSON.stringify(plan.budget));
    if (qualification) {
        await checkCapacity();
    }
    await dispatch(ref, plan);
}
catch {
    console.error('Mixed pilot failed or was cancelled. Check the GitHub job summary and the last local stage.');
    process.exitCode = 1;
}

async function checkCapacity(): Promise<void> {
    console.log('Checking for an idle Browser Run account');
    const result = await execute('cf', ['browser-run', 'devtools', 'session', 'list', '--limit', '100'], {
        signal,
        timeout: 15000
    });
    const sessions: JsonValue = JSON.parse(result.stdout);
    if (!Array.isArray(sessions) || sessions.length !== 0) {
        throw new Error('Browser Run capacity unavailable');
    }
    console.log('Active Browser Run sessions 0');
}

async function dispatch(branch: string, fleet: MixedFleet): Promise<void> {
    const run = await execute('gh', [
        'workflow',
        'run',
        'github-free-distributed-recipe.yml',
        '--ref',
        branch,
        '-f',
        fleet.total === 2 ? 'execution_mode=mixed-rtc-cli' : 'execution_mode=mixed-fleet-cli',
        '-f',
        'rollout_control_plane=false',
        '-f',
        'target_agent_count=' + fleet.total,
        '-f',
        'agents_per_job=' + fleet.roster.github.length
    ], { signal, timeout: 30000 });
    const match = /https:\/\/github\.com\/intact-software-systems\/ar-eye-hunter\/actions\/runs\/(\d+)/.exec(
        run.stdout
    );
    if (!match) {
        throw new Error('No run URL');
    }
    console.log(match[0]);
    const id = match[1];
    try {
        await TryWithPolicy.defaults().maxAttempts(100).maxElapsedMsecs(300000).retryIntervalMsecs(3000)
            .maxRetryIntervalMsecs(5000).retryIf((error) => error instanceof PreparingRunner && !signal.aborted)
            .run(() => readRunner(id));
        if (qualification) {
            await checkCapacity();
        }
        await runCloudflare(id, fleet.roster.cloudflare);
    }
    catch {
        await execute('gh', ['run', 'cancel', id], { timeout: 10000 }).catch(() =>
            console.error('Check GitHub for terminal state.')
        );
        throw new Error('Pilot incomplete');
    }
}

async function readRunner(id: string): Promise<void> {
    const result = await execute('gh', ['run', 'view', id, '--json', 'status,attempt,jobs'], {
        signal,
        timeout: 15000
    });
    const run = JSON.parse(result.stdout);
    if (run.status === 'completed' || run.attempt !== 1) {
        throw new Error('Unexpected workflow state');
    }
    for (const job of run.jobs) {
        for (const step of job.steps) {
            if (step.name === 'Run the hosted RTC pair' && step.status === 'in_progress') {
                return;
            }
        }
    }
    throw new PreparingRunner();
}

async function runCloudflare(id: string, agentIds: readonly string[]): Promise<void> {
    const sessions: string[] = [];
    const startup = AbortSignal.any([signal, AbortSignal.timeout(qualification ? 225000 : 150000)]);
    try {
        for (const agentId of agentIds) {
            console.log('Acquiring ' + agentId);
            const acquired = await execute('cf', [
                'browser-run',
                'devtools',
                'browser',
                'create',
                '--keep-alive',
                '540000'
            ], { signal: startup, timeout: 30000 });
            const session = JSON.parse(acquired.stdout).sessionId;
            if (typeof session !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(session)) {
                throw new Error('Invalid session');
            }
            sessions.push(session);
            const script = createCloudflareLaunchScript('mixed-' + id + '-1', agentId);
            await execute('cf', [
                'browser-run',
                'script',
                'execute',
                session,
                '--text',
                '--library',
                'playwright',
                '--code',
                script
            ], { signal: startup, timeout: 50000 });
        }
        console.log('Waiting for the GitHub receipt and ICE checks');
        await execute('gh', ['run', 'watch', id, '--exit-status', '--interval', '5'], { signal, timeout: 490000 });
    }
    finally {
        let count = 0;
        for (let offset = 0; offset < sessions.length; offset += 5) {
            const closed = await Promise.allSettled(
                sessions.slice(offset, offset + 5).map((session) =>
                    execute('cf', ['browser-run', 'devtools', 'browser', 'delete', session, '--force'], {
                        timeout: 15000
                    })
                )
            );
            count += closed.filter((result) => result.status === 'fulfilled').length;
        }
        console.log('Cloudflare browsers deleted ' + count + '/' + sessions.length);
        if (count !== sessions.length) {
            throw new Error('Incomplete cleanup');
        }
    }
}
