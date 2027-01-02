import { load } from 'js-yaml';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { TestContext } from 'vitest';

import { runWorkflowSteps } from './run-workflow-steps.ts';

interface UndoHost {
    readonly at: (name: string) => string;
    readonly environment: Readonly<Record<string, string>>;
}

interface UndoWorkflow {
    readonly on: {
        readonly workflow_dispatch: { readonly inputs: Readonly<Record<string, { readonly type: string; readonly options: readonly string[]; }>>; };
    };
    readonly concurrency: { readonly group: string; readonly 'cancel-in-progress': boolean; readonly queue: string; };
}

const repoRoot = path.resolve(__dirname, '../../..');
const workflowFile = 'undo-api-update.yml';
const commit = 'a'.repeat(40);

// The host side: ssh acts on a folder, and the API answers with the commit that the undo brought.
const commandPorts = {
    ssh: 'shift 3\nHOME="$HOST_HOME" TMPDIR="$HOST_TMP" exec bash -c "$*"',
    curl: `printf '{"build":{"id":"%s"}}' "$RUNNING_COMMIT"`,
    sleep: ':'
};

const undoScript = `#!/usr/bin/env bash
printf '%s|%s\\n' "$*" "$RALLAR_CONTROLLER_LOCK_HELD" >>"$HOST_HOME/effects"
printf '%s' "\${TABLE_NEARBY-unset}" >"$HOST_HOME/table-nearby"
echo "RALLAR_RUN_SUMMARY=The API went back."
printf '==> Service status\\nprivate journal line\\nRollout complete: a -> b\\n'
[[ -z "\${FAILS:-}" ]] || exit 1
echo "RALLAR_API_COMMIT=${commit}"
`;

async function createUndoHost(context: TestContext): Promise<UndoHost> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-undo-workflow-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const at = (name: string) => path.join(directory, name);
    const controller = 'source/scripts/hosted-rallar/controller';
    for (const name of ['bin', 'runner', 'host', 'host-tmp', controller]) {
        await mkdir(at(name), { recursive: true });
    }
    for (const [name, body] of Object.entries(commandPorts)) {
        await writeFile(at(`bin/${name}`), `#!/usr/bin/env bash\nset -euo pipefail\n${body}\n`, { mode: 0o755 });
    }
    for (const name of ['rallar-controller-lock.sh', 'rallar-public-rollout.sh']) {
        await copyFile(path.join(repoRoot, 'scripts/hosted-rallar/controller', name), at(`${controller}/${name}`));
    }
    await writeFile(at(`${controller}/25-undo-api-rollout.sh`), undoScript, { mode: 0o755 });
    return {
        at,
        environment: {
            PATH: `${at('bin')}:${process.env.PATH}`,
            HOME: at('runner'),
            HOST_HOME: at('host'),
            HOST_TMP: at('host-tmp'),
            RUNNER_TEMP: at('runner'),
            GITHUB_STEP_SUMMARY: at('summary'),
            RALLAR_CONTROLLER_LOCK_ROOT: at('host'),
            RUNNING_COMMIT: commit
        }
    };
}

function runUndo(context: TestContext, host: UndoHost, action: string, environment: Readonly<Record<string, string>> = {}): Promise<string> {
    return runWorkflowSteps(context, {
        workflow: workflowFile,
        job: 'undo',
        expressions: {
            'inputs.action': action,
            'secrets.HETZNER_SSH_PRIVATE_KEY': 'fixture-private-key',
            'secrets.HETZNER_KNOWN_HOSTS': 'api.example.test ssh-ed25519 fixture',
            'secrets.HETZNER_HOST': 'api.example.test',
            'secrets.HETZNER_USER': 'root',
            'vars.TABLE_NEARBY': environment.VARIABLE ?? ''
        },
        cwd: host.at('source'),
        environment: { ...host.environment, ...environment }
    });
}

/** Starts a rollout that holds the lock on the server until the returned function ends it. */
async function startRollout(context: TestContext, host: UndoHost): Promise<() => void> {
    const rollout = spawn('bash', [
        '-c',
        'source "$LOCK_SCRIPT" && rallar_lock_controller && echo held && cat && echo "rollout ended" >>"$HOST_HOME/effects"'
    ], {
        env: { ...host.environment, LOCK_SCRIPT: path.join(repoRoot, 'scripts/hosted-rallar/controller/rallar-controller-lock.sh') },
        stdio: ['pipe', 'pipe', 'inherit']
    });
    context.onTestFinished(() => {
        rollout.kill('SIGKILL');
    });
    await once(rollout.stdout, 'data', { signal: context.signal });
    return () => rollout.stdin.end();
}

async function waitUntilUndoWaits(host: UndoHost): Promise<void> {
    await vi.waitFor(async () => expect(await readFile(host.at('runner/undo-api-update.log'), 'utf8')).toContain('Waiting until no rollout runs'), 5_000);
}

async function readWorkflow(name: string): Promise<UndoWorkflow> {
    return load(await readFile(path.join(repoRoot, '.github/workflows', name), 'utf8')) as UndoWorkflow;
}

describe('the workflow Undo API Update', () => {
    it('offers the two actions, and begins with none chosen', async () => {
        const { inputs } = (await readWorkflow(workflowFile)).on.workflow_dispatch;

        expect(Object.keys(inputs)).toEqual(['action']);
        expect(inputs.action).toMatchObject({ type: 'choice', options: ['choose an action', 'undo', 'release the hold'], default: 'choose an action' });
    });

    it('does not reach the server when no action is chosen, and says so', async (context) => {
        const host = await createUndoHost(context);

        await expect(runUndo(context, host, 'choose an action')).rejects.toMatchObject({
            stdout: expect.stringContaining('::error title=Undo API Update::No action was chosen. Nothing was changed.')
        });

        expect(await readdir(host.at('host'))).toEqual([]);
        expect(await readFile(host.at('summary'), 'utf8')).toContain('No action was chosen.');
    });

    it.for(['hetzner-supported-distributed-manifests.yml', 'deploy-hetzner-controller.yml', 'hetzner-headless-browsers.yml'])(
        'waits in no queue with %s, and nothing takes its place in its own',
        async (other) => {
            const { concurrency } = await readWorkflow(workflowFile);

            expect(concurrency).toMatchObject({ 'cancel-in-progress': false, queue: 'max' });
            expect(concurrency.group).not.toBe((await readWorkflow(other)).concurrency.group);
        }
    );

    it.for(['undo', 'release the hold'])('runs %s under the lock, states it on its page, and confirms the commit', async (action, context) => {
        const host = await createUndoHost(context);

        const output = await runUndo(context, host, action);

        expect(await readFile(host.at('host/effects'), 'utf8')).toBe(`${action}|1\n`);
        expect(output).toContain('::notice title=Undo API Update::The API went back.\n');
        expect(output).not.toContain('private journal line');
        const summary = await readFile(host.at('summary'), 'utf8');
        expect(summary).toMatch(/^The API went back\.\n/);
        expect(summary).toContain(`after this run: \`${commit}\``);
        expect(await readdir(host.at('host-tmp'))).toEqual([]);
    });

    it.for(['true', ''])('hands the server the variable TABLE_NEARBY, here %j', async (variable, context) => {
        const host = await createUndoHost(context);

        await runUndo(context, host, 'release the hold', { VARIABLE: variable });

        expect(await readFile(host.at('host/effects'), 'utf8')).toBe('release the hold|1\n');
        expect(await readFile(host.at('host/table-nearby'), 'utf8')).toBe(variable);
    });

    it('is red with the reason when the undo fails, or when the API runs something else', async (context) => {
        const host = await createUndoHost(context);

        await expect(runUndo(context, host, 'undo', { FAILS: '1' })).rejects.toMatchObject({
            code: 1,
            stdout: expect.stringContaining('::error title=Undo API Update::The API went back.')
        });
        await expect(runUndo(context, host, 'undo', { RUNNING_COMMIT: 'b'.repeat(40) })).rejects.toMatchObject({ code: 1 });
    });

    it('waits for the rollout that runs on the server', async (context) => {
        const host = await createUndoHost(context);
        const endRollout = await startRollout(context, host);

        const undone = runUndo(context, host, 'undo');
        await waitUntilUndoWaits(host);
        endRollout();
        await undone;

        expect(await readFile(host.at('host/effects'), 'utf8')).toBe('rollout ended\nundo|1\n');
    });

    it('undoes nothing when its run was cancelled while it waited', async (context) => {
        const host = await createUndoHost(context);
        // The first reader of what the server says is the run on GitHub.
        await writeFile(host.at('bin/tee'), '#!/usr/bin/env bash\n[[ -e "$HOME/reader" ]] || echo "$$" >"$HOME/reader"\nexec /usr/bin/tee "$@"\n', {
            mode: 0o755
        });
        const endRollout = await startRollout(context, host);
        const undone = expect(runUndo(context, host, 'undo')).rejects.toThrow();
        await waitUntilUndoWaits(host);

        process.kill(Number(await readFile(host.at('runner/reader'), 'utf8')), 'SIGKILL');
        endRollout();
        await undone;

        expect(await readFile(host.at('host/effects'), 'utf8')).toBe('rollout ended\n');
    });
});
