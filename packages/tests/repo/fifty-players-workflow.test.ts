import { load } from 'js-yaml';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

interface WorkflowJob {
    readonly if?: string;
    readonly needs?: string | readonly string[];
    readonly environment?: string;
    readonly steps: readonly Readonly<{ name: string; run?: string; }>[];
}

interface WorkflowDocument {
    readonly on: Readonly<Record<string, object | null>>;
    readonly jobs: Readonly<Record<'plan' | 'rehearsal' | 'live' | 'verdict', WorkflowJob>>;
}

interface PlayActionDocument {
    readonly runs: { readonly steps: readonly ActionStep[]; };
}

interface ActionStep {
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

    it('uploads a live result only encrypted, and shows its log to nobody', () => {
        const uploads = playAction.runs.steps.filter((step) => step.with?.path !== undefined);
        expect(uploads.map((step) => [step.if, step.with?.path])).toEqual([
            ['${{ always() && inputs.target == \'local\' }}', 'tmp/perf/fifty-players'],
            ['${{ always() && inputs.target == \'live\' }}', 'tmp/fifty-players-encrypted']
        ]);
        const play = playAction.runs.steps.find(({ run }) => run?.includes('npm run perf:fifty-players'));
        expect(play?.run).toContain('if [ "$PLAY_TARGET" = live ]; then');
        expect(play?.run).toContain('exec >tmp/fifty-players-live.log 2>&1');
        expect(workflow.jobs.verdict.if).toContain('inputs.target == \'local\'');
    });

    it('gives a secret and the production environment to the live machines only', () => {
        const { live, ...others } = workflow.jobs;
        expect(live.environment).toBe('production');
        expect(JSON.stringify(live)).toContain('secrets.');
        expect(JSON.stringify(others)).not.toMatch(/secrets\.|"environment"/u);
    });

    it('plans every machine and one start in the future', () => {
        const { output } = planMachines({});
        expect(output).toContain('machines=[1,2,3]\n');
        const startAt = Date.parse(/^start_at=(.+)$/mu.exec(output)?.[1] ?? '');
        expect(startAt).toBeGreaterThan(Date.now() + 10 * 60_000);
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
        expect(workflow.jobs.verdict.steps.some(({ run }) => run === 'npm run perf:fifty-players -- --merge')).toBe(true);
    });
});
