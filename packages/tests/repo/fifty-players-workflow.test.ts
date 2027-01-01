import { load } from 'js-yaml';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

interface WorkflowJob {
    readonly name: string;
    readonly if?: string;
    readonly needs?: string | readonly string[];
    readonly environment?: string;
    readonly steps: readonly Readonly<{ name: string; run?: string; }>[];
}

interface WorkflowDocument {
    readonly permissions: Readonly<Record<string, string>>;
    readonly on: Readonly<Record<string, object | null>>;
    readonly concurrency: Readonly<Record<string, string | boolean>>;
    readonly jobs: Readonly<Record<'plan' | 'rehearsal' | 'live' | 'verdict', WorkflowJob>>;
}

interface PlayActionDocument {
    readonly runs: { readonly steps: readonly ActionStep[]; };
}

interface ActionStep {
    readonly id?: string;
    readonly env?: Readonly<Record<string, string | number>>;
    readonly name: string;
    readonly if?: string;
    readonly run?: string;
    readonly with?: Readonly<Record<string, string>>;
}

const REPOSITORY = path.resolve(__dirname, '../../..');
const ENCRYPT_RESULT = path.join(REPOSITORY, 'tests/playwright/fifty-players/encrypt-result.sh');

const workflow = readYaml<WorkflowDocument>('.github/workflows/fifty-players.yml');
const playAction = readYaml<PlayActionDocument>('.github/actions/play-fifty-players/action.yml');

let workingDirectory: string;

function readYaml<Document>(file: string): Document {
    return load(readFileSync(path.join(REPOSITORY, file), 'utf8')) as Document;
}

beforeEach(() => {
    workingDirectory = mkdtempSync(path.join(tmpdir(), 'fifty-players-workflow-'));
});

afterEach(() => {
    rmSync(workingDirectory, { recursive: true, force: true });
});

/** Runs the planning step's own script as the runner does. */
function planMachines(inputs: Readonly<Record<string, string>>): Readonly<{ status: number | null; output: string; }> {
    const outputFile = path.join(workingDirectory, 'output');
    const script = workflow.jobs.plan.steps.find(({ name }) => name === 'Plan the machines')?.run ?? '';
    const { status } = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
        cwd: REPOSITORY,
        env: {
            ...process.env,
            PLAY_TARGET: 'local',
            PLAY_APPROVED: 'false',
            PLAY_PLAYERS: '50',
            PLAY_MACHINES: '3',
            PLAY_SECONDS: '600',
            PLAY_ATTEMPT: '1',
            RESULT_CERTIFICATE: '',
            ...inputs,
            GITHUB_OUTPUT: outputFile
        }
    });
    return { status, output: status === 0 ? readFileSync(outputFile, 'utf8') : '' };
}

/** Runs the playing step's own script as the runner does, with a `node` that says something and a `sleep` that ends at once. */
function playMachine(
    { target, startAt, nodeStatus }: Readonly<{ target: string; startAt: string; nodeStatus: number; }>
): Readonly<{ status: number | null; shown: string; log: string; sleptSeconds: number; }> {
    const commands = path.join(workingDirectory, 'bin');
    const sleeps = path.join(workingDirectory, 'sleeps');
    const log = path.join(workingDirectory, 'tmp/fifty-players-live.log');
    mkdirSync(commands, { recursive: true });
    writeFileSync(path.join(commands, 'node'), `#!/bin/sh\necho figures\necho reasons >&2\nexit ${nodeStatus}\n`, { mode: 0o755 });
    writeFileSync(path.join(commands, 'sleep'), `#!/bin/sh\necho "$1" >'${sleeps}'\n`, { mode: 0o755 });
    const script = playAction.runs.steps.find(({ name }) => name === 'Play the rooms of this machine')?.run ?? '';
    const { status, stdout, stderr } = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
        cwd: workingDirectory,
        env: {
            PATH: `${commands}:${process.env.PATH}`,
            PLAY_TARGET: target,
            PLAY_TARGET_WORDS: '',
            PLAY_PLAYERS: '50',
            PLAY_SECONDS: '600',
            PLAY_START_AT: startAt,
            PLAY_MACHINE: '1/16'
        },
        encoding: 'utf8'
    });
    return {
        status,
        shown: stdout + stderr,
        log: existsSync(log) ? readFileSync(log, 'utf8') : '',
        sleptSeconds: existsSync(sleeps) ? Number(readFileSync(sleeps, 'utf8')) : 0
    };
}

/** A throwaway key and the certificate that a person would give to the run. */
function createResultKey(): Readonly<{ keyFile: string; certificate: string; }> {
    const keyFile = path.join(workingDirectory, 'key.pem');
    const { stdout } = spawnSync('openssl', [
        ...['req', '-x509', '-newkey', 'rsa:3072', '-nodes', '-days', '2', '-subj', '/CN=test'],
        ...['-keyout', keyFile, '-outform', 'DER']
    ]);
    return { keyFile, certificate: stdout.toString('base64') };
}

describe('fifty players workflow', () => {
    it('starts only when a person dispatches it', () => {
        expect(Object.keys(workflow.on)).toEqual(['workflow_dispatch']);
    });

    it('refuses a live run without the approval of the maintainer before any machine starts', () => {
        const { certificate } = createResultKey();
        const live = { PLAY_TARGET: 'live', RESULT_CERTIFICATE: certificate };
        expect(planMachines(live).status).toBe(1);
        expect(planMachines({ ...live, PLAY_APPROVED: 'true' }).status).toBe(0);
        expect(workflow.jobs.live.needs).toBe('plan');
        expect(workflow.jobs.live.if).toContain('inputs.maintainer_approved_live_run');
    });

    it('refuses to repeat a live run, since the approval was for one', () => {
        const { certificate } = createResultKey();
        const live = { PLAY_TARGET: 'live', PLAY_APPROVED: 'true', RESULT_CERTIFICATE: certificate };
        expect(planMachines({ ...live, PLAY_ATTEMPT: '2' }).status).toBe(1);
        expect(planMachines({ PLAY_ATTEMPT: '2' }).status).toBe(0);
        expect(workflow.jobs.live.if).toContain('github.run_attempt == 1');
    });

    it.each(['', 'bm90IGEgY2VydGlmaWNhdGU='])('refuses a live run with the result certificate "%s"', (certificate) => {
        const live = { PLAY_TARGET: 'live', PLAY_APPROVED: 'true', RESULT_CERTIFICATE: certificate };
        expect(planMachines(live).status).toBe(1);
    });

    it('lets only the owner of the key read a live result', () => {
        const { keyFile, certificate } = createResultKey();
        const encrypted = path.join(workingDirectory, 'result.cms');
        const { status } = spawnSync('bash', [ENCRYPT_RESULT, encrypted], {
            input: 'the figures',
            env: { ...process.env, RESULT_CERTIFICATE: certificate }
        });
        expect(status).toBe(0);
        expect(readFileSync(encrypted).includes('the figures')).toBe(false);
        const decrypt = ['cms', '-decrypt', '-binary', '-inform', 'DER', '-in', encrypted, '-inkey', keyFile];
        expect(spawnSync('openssl', decrypt).stdout.toString()).toBe('the figures');
    });

    it('leaves nothing of an encrypted file without a certificate', () => {
        const encrypted = path.join(workingDirectory, 'result.cms');
        const { status } = spawnSync('bash', [ENCRYPT_RESULT, encrypted], {
            input: 'the figures',
            env: { ...process.env, RESULT_CERTIFICATE: '' }
        });
        expect(status).not.toBe(0);
        expect(existsSync(encrypted)).toBe(false);
    });

    it('uploads a live result only encrypted', () => {
        const uploads = playAction.runs.steps.filter((step) => step.with?.path !== undefined);
        expect(uploads.map((step) => [step.if, step.with?.path])).toEqual([
            ['${{ always() && inputs.target == \'local\' }}', 'tmp/perf/fifty-players'],
            ['${{ always() && inputs.target == \'live\' && steps.wait.outcome == \'success\' }}', 'tmp/fifty-players-encrypted']
        ]);
        expect(workflow.jobs.verdict.if).toContain('inputs.target == \'local\'');
    });

    it.each([0, 1])('shows nobody how a live machine went when it ends with %i', (nodeStatus) => {
        const startAt = new Date(Date.now() + 60_000).toISOString();
        const { status, shown, log, sleptSeconds } = playMachine({ target: 'live', startAt, nodeStatus });
        expect({ status, shown }).toEqual({ status: nodeStatus, shown: '' });
        expect(log).toContain('figures');
        expect(log).toContain('reasons');
        expect(sleptSeconds, 'the step lasts beyond the window, though its room was lost at once').toBeGreaterThan(650);
    });

    it('ends a live machine at once when the whole window has passed', () => {
        const { status, sleptSeconds } = playMachine({ target: 'live', startAt: '2026-01-01T00:00:00Z', nodeStatus: 0 });
        expect({ status, sleptSeconds }).toEqual({ status: 0, sleptSeconds: 0 });
    });

    it('shows how a rehearsal went, and ends it with its command', () => {
        const startAt = new Date(Date.now() + 60_000).toISOString();
        const { status, shown, sleptSeconds } = playMachine({ target: 'local', startAt, nodeStatus: 1 });
        expect(status).toBe(1);
        expect(shown).toContain('figures');
        expect(sleptSeconds).toBe(0);
    });

    it('waits in the queue of the hosted recipes and rollouts, and cancels none of them', () => {
        expect(workflow.concurrency).toEqual({
            group: '${{ inputs.target == \'live\' && \'hetzner-production-distributed-recipe\' || \'fifty-players-rehearsal\' }}',
            'cancel-in-progress': false,
            queue: 'max'
        });
    });

    it('gives a secret and the production environment to the live machines only', () => {
        const { live, ...others } = workflow.jobs;
        expect(live.environment).toBe('production');
        expect(JSON.stringify(live)).toContain('secrets.');
        expect(JSON.stringify(others)).not.toMatch(/secrets\.|"environment"/u);
    });

    it('plans every machine', () => {
        const { output } = planMachines({});
        expect(output).toContain('machines=[1,2,3]\n');
    });

    it('names every machine so that the others see when it has a runner', () => {
        for (const job of [workflow.jobs.rehearsal, workflow.jobs.live]) {
            expect(job.name).toMatch(/ on machine \$\{\{ matrix\.machine \}\}$/u);
        }
        expect(workflow.permissions).toEqual({ actions: 'read', contents: 'read' });
        const { steps } = playAction.runs;
        const waitIndex = steps.findIndex(({ id }) => id === 'wait');
        const playIndex = steps.findIndex(({ name }) => name === 'Play the rooms of this machine');
        expect(steps[waitIndex]?.run).toContain('wait-for-machines.ts');
        expect(steps[waitIndex]?.env?.GITHUB_TOKEN).toBe('${{ github.token }}');
        expect(waitIndex).toBeLessThan(playIndex);
        expect(steps[playIndex]?.env?.PLAY_START_AT).toBe('${{ steps.wait.outputs.start_at }}');
    });

    it.each([['PLAY_MACHINES', '0'], ['PLAY_MACHINES', 'x'], ['PLAY_MACHINES', '17'], ['PLAY_PLAYERS', '49'], ['PLAY_SECONDS', '1801'], ['PLAY_SECONDS', '']])(
        'refuses %s "%s"',
        (input, value) => {
            expect(planMachines({ [input]: value }).status).toBe(1);
        }
    );

    it('judges the run whatever became of the machines', () => {
        expect(workflow.jobs.verdict.needs).toEqual(['plan', 'rehearsal']);
        expect(workflow.jobs.verdict.if).toContain('always()');
        expect(workflow.jobs.verdict.steps.some(({ run }) => run === 'node tests/playwright/fifty-players/run-fifty-players.ts --merge')).toBe(true);
    });
});
