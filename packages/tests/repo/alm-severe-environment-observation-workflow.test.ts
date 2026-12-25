import { load } from 'js-yaml';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

interface WorkflowJob {
    readonly 'timeout-minutes': number;
    readonly steps: readonly Readonly<{ name: string; run?: string; }>[];
}

interface WorkflowDocument {
    readonly on: Readonly<Record<string, object>>;
    readonly concurrency: Readonly<{ 'cancel-in-progress': boolean; }>;
    readonly jobs: Readonly<Record<string, WorkflowJob>>;
}

const WORKFLOW_NAME = 'alm-severe-environment-observation.yml';
const automationRoot = path.resolve(__dirname, '../../../.github');
const workflow = load(readFileSync(path.join(automationRoot, 'workflows', WORKFLOW_NAME), 'utf8')) as WorkflowDocument;

/** Stands in for the profile: `good` records, `narrow` is refused with a file, any other ends without one. */
const FAKE_PROFILE = `#!/bin/bash
condition="$RALLAR_BLACK_BOX_ALM_SEVERE_CONDITION"
mkdir -p "$RALLAR_BLACK_BOX_STORAGE_DIR"
echo event >"$RALLAR_BLACK_BOX_STORAGE_DIR/events.jsonl"
case "$condition" in
  good) echo {} >"$RALLAR_BLACK_BOX_ALM_SEVERE_OUTPUT_DIR/alm-severe-good-ws-seed-1.json" ;;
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

/** Runs a step's own script as the runner does, with `npm` replaced. */
function runStep(jobId: string, stepName: string, npm: string, environment: Readonly<Record<string, string>>) {
    const script = workflow.jobs[jobId].steps.find(({ name }) => name === stepName)?.run ?? 'exit 99';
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

    it('runs every condition after one that failed, names each result, and keeps the journals of the failed ones', () => {
        const { status, stepSummary } = runStep('runs', 'Run each condition, one after another', FAKE_PROFILE, {
            ALM_SEVERE_CONDITIONS: 'mobile-like narrow good',
            ALM_SEVERE_JOB: 'ws-seed-1-repeat-1',
            ALM_SEVERE_KEEP_JOURNALS: 'false'
        });
        const diagnostics = path.join(runnerTemp, 'alm-severe/diagnostics');
        const withJournal = ['mobile-like', 'narrow', 'good']
            .filter((condition) => existsSync(path.join(diagnostics, condition, 'recorder/events.jsonl')));

        expect(status).toBe(1);
        expect(stepSummary).toMatch(/Runner: \d+ CPUs/u);
        expect(stepSummary).toContain('| mobile-like | **failed, exit 3, no file** |');
        expect(stepSummary).toContain('| narrow | **failed, exit 1; its file is kept** |');
        expect(stepSummary).toContain('| good | recorded |');
        expect(withJournal).toEqual(['mobile-like', 'narrow']);
        expect(readFileSync(path.join(diagnostics, 'mobile-like/run.log'), 'utf8')).toContain('mobile-like broke');
    });

    it('ends a job whose five runs all hang by their own limits, with ten minutes left for its setup and uploads', () => {
        const script = workflow.jobs.runs.steps.find(({ name }) => name === 'Run each condition, one after another')?.run;
        const runLimitMs = Number(/--global-timeout=(\d+)/u.exec(script ?? '')?.[1]);

        expect(5 * runLimitMs).toBeLessThanOrEqual((workflow.jobs.runs['timeout-minutes'] - 10) * 60_000);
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
