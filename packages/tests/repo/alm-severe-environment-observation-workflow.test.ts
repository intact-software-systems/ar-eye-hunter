import { load } from 'js-yaml';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FRESH_DATABASE_MIGRATIONS_TIMEOUT_MS } from '../../../scripts/alm-severe-environment/run-command-on-fresh-database.ts';

type Variables = Readonly<Record<string, string>>;

interface WorkflowJob {
    readonly 'timeout-minutes': number;
    readonly steps: readonly Readonly<{ name: string; run?: string; env?: Variables; }>[];
    readonly env?: Variables;
    readonly outputs?: Variables;
    readonly services?: Readonly<Record<string, Readonly<{ env: Variables; ports: readonly string[]; }>>>;
}

interface WorkflowDocument {
    readonly on: Readonly<{
        workflow_dispatch: Readonly<{ inputs: Readonly<Record<string, Readonly<{ default: string | boolean; }>>>; }>;
    }>;
    readonly concurrency: Readonly<{ 'cancel-in-progress': boolean; }>;
    readonly jobs: Readonly<Record<string, WorkflowJob>>;
}

const WORKFLOW_NAME = 'alm-severe-environment-observation.yml';
const automationRoot = path.resolve(__dirname, '../../../.github');
const workflowText = readFileSync(path.join(automationRoot, 'workflows', WORKFLOW_NAME), 'utf8');
const workflow = load(workflowText) as WorkflowDocument;
const RUN_STEP = 'Run each condition, one after another';

/** Stands in for the profile: `good` records, `poor` with a cell that failed, `narrow` is refused with a file, any other ends without one. */
const FAKE_PROFILE = `#!/bin/bash
condition="$RALLAR_BLACK_BOX_ALM_SEVERE_CONDITION"
mkdir -p "$RALLAR_BLACK_BOX_STORAGE_DIR"
echo event >"$RALLAR_BLACK_BOX_STORAGE_DIR/events.jsonl"
case "$condition" in
  good) echo '{"cells":[{"outcome":{"kind":"passed"}}]}' >"$RALLAR_BLACK_BOX_ALM_SEVERE_OUTPUT_DIR/alm-severe-good-ws-seed-1.json" ;;
  poor) echo '{"cells":[{"outcome":{"kind":"passed"}},{"outcome":{"kind":"failed"}}]}' >"$RALLAR_BLACK_BOX_ALM_SEVERE_OUTPUT_DIR/alm-severe-poor-ws-seed-1.json" ;;
  narrow) echo {} >"$RALLAR_BLACK_BOX_ALM_SEVERE_OUTPUT_DIR/alm-severe-narrow-ws-seed-1.refused.json"; exit 1 ;;
  *) echo "the run of $condition broke"; exit 3 ;;
esac
`;

let runnerTemp: string;

beforeEach(() => {
    runnerTemp = mkdtempSync(path.join(tmpdir(), 'alm-severe-workflow-'));
});

afterEach(() => {
    rmSync(runnerTemp, { recursive: true, force: true });
});

function toStep(jobId: string, stepName: string): WorkflowJob['steps'][number] {
    const step = workflow.jobs[jobId].steps.find(({ name }) => name === stepName);
    if (step === undefined) {
        throw new Error(`The job ${jobId} has no step "${stepName}".`);
    }
    return step;
}

/** The names the workflow reads in its expressions after this prefix, each once. */
function toNamesRead(prefix: string): readonly string[] {
    const expressions = [...workflowText.matchAll(/\$\{\{(.*?)\}\}/gu)].map(([, expression]) => expression).join('\n');
    return [...new Set([...expressions.matchAll(/[\w.]+/gu)].map(([word]) => word))]
        .filter((word) => word.startsWith(prefix))
        .map((word) => word.slice(prefix.length))
        .toSorted();
}

/** What the plan's own step hands on when the workflow is started with its default inputs. */
function planDefaultInputs(): ReadonlyMap<string, string> {
    const { inputs } = workflow.on.workflow_dispatch;
    const step = toStep('plan', 'Plan the jobs');
    const environment = Object.fromEntries(
        Object.entries(step.env ?? {}).map(([name, expression]) => {
            const input = /^\$\{\{ inputs\.(\w+) \}\}$/u.exec(expression)?.[1] ?? '';
            return [name, String(inputs[input].default)];
        })
    );
    const output = path.join(runnerTemp, 'output');
    const { status, stderr } = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step.run ?? ''], {
        encoding: 'utf8',
        env: {
            ...process.env,
            ...environment,
            GITHUB_OUTPUT: output,
            GITHUB_STEP_SUMMARY: path.join(runnerTemp, 'step-summary.md')
        }
    });
    if (status !== 0) {
        throw new Error(`The plan of the default inputs ended with ${status}: ${stderr}`);
    }
    return new Map(
        readFileSync(output, 'utf8').trimEnd().split('\n').map((line): [string, string] => {
            const [name, ...value] = line.split('=');
            return [name, value.join('=')];
        })
    );
}

/** Runs a step's own script as the runner does, with `npm` replaced. */
function runStep(jobId: string, stepName: string, npm: string, environment: Variables) {
    const script = toStep(jobId, stepName).run ?? '';
    const bin = path.join(runnerTemp, 'bin');
    const stepSummary = path.join(runnerTemp, 'step-summary.md');
    mkdirSync(bin);
    writeFileSync(path.join(bin, 'npm'), npm, { mode: 0o755 });
    const { status } = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
        env: {
            ...process.env,
            ...environment,
            PATH: `${bin}:${process.env.PATH}`,
            RUNNER_TEMP: runnerTemp,
            GITHUB_STEP_SUMMARY: stepSummary
        }
    });
    return { status, stepSummary: readFileSync(stepSummary, 'utf8') };
}

describe('ALM severe environment observation workflow', () => {
    it('is started by hand only, cancels no run under way, and is named by no other workflow or action', () => {
        const others = readdirSync(automationRoot, { recursive: true, encoding: 'utf8' })
            .filter((file) => /\.ya?ml$/u.test(file) && path.basename(file) !== WORKFLOW_NAME);

        expect(Object.keys(workflow.on)).toEqual(['workflow_dispatch']);
        expect(workflow.concurrency['cancel-in-progress']).toBe(false);
        expect(others).toContain('workflows/branch-release-gate.yml');
        expect(others.filter((file) => readFileSync(path.join(automationRoot, file), 'utf8').includes(WORKFLOW_NAME)))
            .toEqual([]);
    });

    it('quotes every default that is a list of numbers, which GitHub reads as one number without quotes', () => {
        const defaults = [...workflowText.matchAll(/^ +default: (.+)$/gmu)].map(([, value]) => value);

        expect(defaults).toContain('\'1,2,3,4,5\'');
        expect(defaults.filter((value) => /^[\d,]+$/u.test(value))).toEqual([]);
    });

    it('runs every condition after one that failed, names each result, and keeps the journals of the failed ones and of failed cells', () => {
        const { status, stepSummary } = runStep('runs', RUN_STEP, FAKE_PROFILE, {
            ALM_SEVERE_CONDITIONS: 'mobile-like narrow poor good',
            ALM_SEVERE_JOB: 'ws-seed-1-repeat-1',
            ALM_SEVERE_KEEP_JOURNALS: 'false'
        });
        const diagnostics = path.join(runnerTemp, 'alm-severe/diagnostics');
        const withJournal = ['mobile-like', 'narrow', 'poor', 'good']
            .filter((condition) => existsSync(path.join(diagnostics, condition, 'recorder/events.jsonl')));

        expect(status).toBe(1);
        expect(stepSummary).toMatch(/Runner: \d+ CPUs/u);
        expect(stepSummary).toContain('| mobile-like | **failed, exit 3, no file** |');
        expect(stepSummary).toContain('| narrow | **failed, exit 1; its file is kept** |');
        expect(stepSummary).toContain('| poor | recorded |');
        expect(stepSummary).toContain('| good | recorded |');
        expect(withJournal).toEqual(['mobile-like', 'narrow', 'poor']);
        expect(readFileSync(path.join(diagnostics, 'mobile-like/run.log'), 'utf8')).toContain('mobile-like broke');
    });

    it('ends a job whose five runs all hang by their own limits, with ten minutes left for its setup and uploads', () => {
        const { run = '' } = toStep('runs', RUN_STEP);
        const runLimitMs = Number(/--global-timeout=(\d+)/u.exec(run)?.[1]) + FRESH_DATABASE_MIGRATIONS_TIMEOUT_MS;

        expect(5 * runLimitMs).toBeLessThanOrEqual((workflow.jobs.runs['timeout-minutes'] - 10) * 60_000);
    });

    it('gives the runs the PostgreSQL server that the job starts beside them', () => {
        const { env, services } = workflow.jobs.runs;
        const { username, password, hostname, port, pathname } = new URL(env?.DATABASE_URL ?? '');
        const postgres = services?.postgres;

        expect(postgres?.env).toEqual({
            POSTGRES_USER: username,
            POSTGRES_PASSWORD: password,
            POSTGRES_DB: pathname.slice(1)
        });
        expect(hostname).toBe('localhost');
        expect(postgres?.ports).toEqual([`${port}:5432`]);
    });

    it('calls only scripts and actions that exist', () => {
        const { scripts } = JSON.parse(readFileSync(path.join(automationRoot, '../package.json'), 'utf8')) as {
            readonly scripts: Variables;
        };
        const called = [...workflowText.matchAll(/npm run (?:--silent )?([\w:-]+)/gu)].map(([, name]) => name);
        const files = [...workflowText.matchAll(/(?:scripts|\.github\/actions)\/[\w./-]+/gu)].map(([file]) => file);

        expect(called).toHaveLength(2);
        expect(called.filter((name) => scripts[name] === undefined)).toEqual([]);
        expect(files).toContain('scripts/alm-severe-environment/run-alm-severe-observation-plan.ts');
        expect(files.filter((file) => !existsSync(path.join(automationRoot, '..', file)))).toEqual([]);
    });

    it('plans its default inputs, and reads no input, job field or output that is not there', () => {
        const planned = planDefaultInputs();
        const jobs = JSON.parse(planned.get('jobs') ?? '') as readonly object[];

        expect(jobs).toHaveLength(15);
        expect(toNamesRead('matrix.')).toEqual(Object.keys(jobs[0]).toSorted());
        expect(toNamesRead('inputs.')).toEqual(Object.keys(workflow.on.workflow_dispatch.inputs).toSorted());
        expect(toNamesRead('steps.plan.outputs.')).toEqual([...planned.keys()].toSorted());
        expect(toNamesRead('needs.plan.outputs.')).toEqual(Object.keys(workflow.jobs.plan.outputs ?? {}).toSorted());
    });

    it('states why there is no summary where the runs cannot be joined', () => {
        const refusal = '#!/bin/bash\necho "No summary: run-2 has another main commit" >&2\nexit 1\n';
        const { status, stepSummary } = runStep('summary', 'Join the runs into the summary', refusal, {
            ALM_SEVERE_ASKED: 'good/ws=1',
            ALM_SEVERE_REFUSALS: ''
        });

        expect(status).toBe(1);
        expect(stepSummary).toContain('run-2 has another main commit');
    });
});
