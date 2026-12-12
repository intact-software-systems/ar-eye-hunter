import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { TryWithPolicy } from '../../../packages/shared/resilience/try-with-policy.ts';

import { createCloudflareLaunchScript } from './join-mixed-rtc-agent.ts';

const execute = promisify(execFile);
const cancellation = new AbortController();
process.once('SIGINT', () => cancellation.abort());
process.once('SIGTERM', () => cancellation.abort());
const signal = AbortSignal.any([cancellation.signal, AbortSignal.timeout(900000)]);
const [ref] = process.argv.slice(2);

class PreparingRunner extends Error {}

if (!ref || !process.env.CLOUDFLARE_ACCOUNT_ID) {
    console.error('Set CLOUDFLARE_ACCOUNT_ID and pass a trusted branch name.');
    process.exit(2);
}

try {
    await dispatch(ref);
}
catch {
    console.error('Mixed pilot failed or was cancelled. Check the GitHub job summary and the last local stage.');
    process.exitCode = 1;
}

async function dispatch(branch: string): Promise<void> {
    const run = await execute('gh', [
        'workflow',
        'run',
        'github-free-distributed-recipe.yml',
        '--ref',
        branch,
        '-f',
        'execution_mode=mixed-rtc-cli',
        '-f',
        'rollout_control_plane=false',
        '-f',
        'target_agent_count=2'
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
        await runCloudflare(id);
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

async function runCloudflare(id: string): Promise<void> {
    console.log('Acquiring one Cloudflare browser');
    const acquired = await execute('cf', ['browser-run', 'devtools', 'browser', 'create', '--keep-alive', '540000'], {
        signal,
        timeout: 30000
    });
    const session = JSON.parse(acquired.stdout).sessionId;
    if (typeof session !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(session)) {
        throw new Error('Invalid session');
    }
    try {
        const script = createCloudflareLaunchScript('mixed-' + id + '-1');
        console.log('Joining the isolated room');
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
        ], { signal, timeout: 50000 });
        console.log('Waiting for the GitHub receipt and ICE checks');
        await execute('gh', ['run', 'watch', id, '--exit-status', '--interval', '5'], { signal, timeout: 490000 });
    }
    finally {
        await execute('cf', ['browser-run', 'devtools', 'browser', 'delete', session, '--force'], { timeout: 12000 });
        console.log('Cloudflare browser deleted');
    }
}
