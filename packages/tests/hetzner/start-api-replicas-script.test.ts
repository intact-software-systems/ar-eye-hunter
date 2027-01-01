import { load } from 'js-yaml';
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TestContext } from 'vitest';

import { runOwnedTestProcess, type OwnedTestProcessOutcome } from './owned-test-process.ts';
import { runWorkflowSteps } from './run-workflow-steps.ts';

interface RunnerStep {
    readonly name?: string;
    readonly if?: string;
}

interface StartFixture {
    readonly directory: string;
    readonly environment: Readonly<Record<string, string>>;
}

const repoRoot = path.resolve(__dirname, '../../..');
const controllerDirectory = path.join(repoRoot, 'scripts/hosted-rallar/controller');
const startScriptPath = path.join(controllerDirectory, '21-start-api-replicas.sh');
const runnerWorkflow = 'hetzner-distributed-recipe-runner.yml';
const stepName = 'Start every API replica';
const startEveryReplica = ['rallar-api-v1.service', 'rallar-api-v1-2.service', 'rallar-api-v1-3.service'].map((unit) => `start -- ${unit}`);

/** Stub `systemctl` notes its calls and runs OWNED_SYSTEMCTL_HOOK; stub `ssh` runs the remote command here. */
async function createStartFixture(context: TestContext): Promise<StartFixture> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-start-api-replicas-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const binDirectory = path.join(directory, 'bin');
    await mkdir(binDirectory);
    await mkdir(path.join(directory, 'controller-lock'));
    await symlink(controllerDirectory, path.join(directory, 'rallar-controller'));
    const stubs = {
        systemctl: 'printf "%s\\n" "$*" >>"${OWNED_DIRECTORY}/calls"; eval "${OWNED_SYSTEMCTL_HOOK:-}"',
        id: 'echo 0',
        ssh: '[[ "$3" == owned-user@owned-host ]] && exec bash -c "${@: -1}"'
    };
    for (const [name, body] of Object.entries(stubs)) {
        await writeFile(path.join(binDirectory, name), `#!/usr/bin/env bash\n${body}\n`);
        await chmod(path.join(binDirectory, name), 0o755);
    }
    return {
        directory,
        environment: {
            PATH: `${binDirectory}${path.delimiter}${process.env.PATH}`,
            HOME: directory,
            LC_ALL: 'C',
            OWNED_DIRECTORY: directory,
            RALLAR_CONTROLLER_LOCK_ROOT: path.join(directory, 'controller-lock')
        }
    };
}

async function runStart(
    context: TestContext,
    fixture: StartFixture,
    input: { readonly args: readonly string[]; readonly environment: Readonly<Record<string, string>>; }
): Promise<OwnedTestProcessOutcome> {
    return await runOwnedTestProcess(context, {
        executable: 'bash',
        args: [startScriptPath, ...input.args],
        options: { env: { ...fixture.environment, ...input.environment } }
    });
}

async function runWorkflowStart(context: TestContext, fixture: StartFixture): Promise<string> {
    return await runWorkflowSteps(context, {
        workflow: runnerWorkflow,
        job: 'run',
        stepNames: [stepName],
        expressions: {
            'secrets.HETZNER_HOST': 'owned-host',
            'secrets.HETZNER_USER': 'owned-user',
            'secrets.RALLAR_DATABASE_BACKUP_SETTINGS': '',
            'secrets.RALLAR_ALERTS_URL': '',
            'secrets.RALLAR_ALERTS_HEARTBEAT_URL_API': ''
        },
        cwd: fixture.directory,
        environment: fixture.environment
    });
}

/** Holds the controller lock, as a rollout or a fault does, until the returned release or the end of the test. */
async function holdControllerLock(context: TestContext, fixture: StartFixture): Promise<() => Promise<void>> {
    const heldPath = path.join(fixture.directory, 'held');
    const holder = runOwnedTestProcess(context, {
        executable: 'flock',
        args: [
            path.join(fixture.directory, 'controller-lock', 'controller.lock'),
            'bash',
            '-c',
            ': >"$1"; while [[ -e "$1" ]]; do sleep 0.05; done',
            'bash',
            heldPath
        ],
        options: {}
    });
    const release = async () => {
        await rm(heldPath, { force: true });
        await holder;
    };
    context.onTestFinished(release);
    await expect.poll(async () => await readFile(heldPath, 'utf8').catch(() => 'not held'), { timeout: 10_000 }).toBe('');
    return release;
}

async function readCalls(fixture: StartFixture): Promise<string[]> {
    const calls = await readFile(path.join(fixture.directory, 'calls'), 'utf8').catch(() => '');
    return calls.split('\n').filter((call) => call !== '');
}

async function readStarts(fixture: StartFixture): Promise<string[]> {
    return (await readCalls(fixture)).filter((call) => call.startsWith('start '));
}

describe('Hetzner start of every api replica', { timeout: 30_000 }, () => {
    it('waits, in the workflow\'s own step, for the controller lock and then starts every api replica unit', async (context) => {
        const fixture = await createStartFixture(context);
        const release = await holdControllerLock(context, fixture);
        const waiting = new Promise<void>((resolve) => setTimeout(resolve, 1_500));
        const run = runWorkflowStart(context, fixture);

        await waiting;
        expect(await readCalls(fixture)).toEqual([]);
        await release();
        await run;

        expect(await readStarts(fixture)).toEqual(startEveryReplica);
    });

    it('fails, starting nothing, when the controller lock does not become free within the bound', async (context) => {
        const fixture = await createStartFixture(context);
        await holdControllerLock(context, fixture);

        const run = runStart(context, fixture, { args: ['--lock-wait-seconds', '1'], environment: {} });

        await expect(run).rejects.toMatchObject({ stderr: expect.stringContaining('The controller lock was not free within 1 s') });
        expect(await readCalls(fixture)).toEqual([]);
    });

    it.for([
        { failure: 'cannot be started', hook: '[[ "$*" != "start -- rallar-api-v1.service" ]] || exit 1' },
        { failure: 'is not active after its start', hook: '[[ "$*" != "is-active --quiet -- rallar-api-v1.service" ]] || exit 3' }
    ])('starts the other replicas and fails when one $failure', async ({ hook }, context) => {
        const fixture = await createStartFixture(context);

        const run = runStart(context, fixture, { args: [], environment: { OWNED_SYSTEMCTL_HOOK: hook } });

        await expect(run).rejects.toMatchObject({ stderr: expect.stringContaining('rallar-api-v1.service is not running') });
        expect(await readStarts(fixture)).toEqual(startEveryReplica);
    });

    it('is a step of the runner for a manifest with a fault alone, whatever the run came to', async () => {
        const text = await readFile(path.join(repoRoot, '.github/workflows', runnerWorkflow), 'utf8');
        const { steps } = (load(text) as { readonly jobs: { readonly run: { readonly steps: readonly RunnerStep[]; }; }; }).jobs.run;
        const startAt = steps.findIndex(({ name }) => name === stepName);

        expect(steps[startAt]?.if).toBe(
            'always() && inputs.operator_phase != \'prepare\' && steps.run_recipe.outcome != \'skipped\' && ' +
                'steps.manifest_materialization.outputs.has_api_replica_fault == \'true\''
        );
        // A cancelled job has minutes left, so the replicas come before the evidence, which every later step still collects.
        expect(steps[startAt - 1]?.name).toBe('Run distributed recipe');
        expect(steps.slice(startAt).every((step) => step.if?.startsWith('always()'))).toBe(true);
    });
});
