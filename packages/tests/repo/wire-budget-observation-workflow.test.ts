import { load } from 'js-yaml';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
    WIRE_BUDGET_REPORT_NAME,
    WIRE_FIGURES_DIRECTORY
} from '../../../tests/playwright/wire-meter/wire-meter-services.ts';

interface WorkflowStep {
    readonly name: string;
    readonly if?: string;
    readonly run?: string;
    readonly uses?: string;
    readonly with?: Readonly<Record<string, string | number>>;
    readonly 'continue-on-error'?: boolean;
}

interface WorkflowDocument {
    readonly on: Readonly<Record<string, object | null>>;
    readonly jobs: Readonly<Record<string, Readonly<{ 'continue-on-error'?: boolean; steps: readonly WorkflowStep[]; }>>>;
}

const WORKFLOW_NAME = 'wire-budget-observation.yml';
const automationRoot = path.resolve(__dirname, '../../../.github');
const workflow = load(readFileSync(path.join(automationRoot, 'workflows', WORKFLOW_NAME), 'utf8')) as WorkflowDocument;
const job = workflow.jobs['wire-budget-observation'];

let workingDirectory: string;

beforeEach(() => {
    workingDirectory = mkdtempSync(path.join(tmpdir(), 'wire-budget-workflow-'));
});

afterEach(() => {
    rmSync(workingDirectory, { recursive: true, force: true });
});

/** Runs the publishing step's own script as the runner does. */
function publishVerdict(): Readonly<{ summary: string; stdout: string; }> {
    const stepSummary = path.join(workingDirectory, 'step-summary.md');
    const script = job.steps.find(({ name }) => name === 'Publish the verdict')?.run ?? '';
    const { status, stdout } = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
        cwd: workingDirectory,
        encoding: 'utf8',
        env: { ...process.env, GITHUB_STEP_SUMMARY: stepSummary }
    });
    expect(status).toBe(0);
    return { summary: readFileSync(stepSummary, 'utf8'), stdout };
}

describe('wire budget observation workflow', () => {
    it('blocks nothing: it runs daily and on dispatch, and no other workflow or action names it', () => {
        const others = readdirSync(automationRoot, { recursive: true, encoding: 'utf8' })
            .filter((file) => /\.ya?ml$/u.test(file) && path.basename(file) !== WORKFLOW_NAME);

        expect(Object.keys(workflow.on).toSorted()).toEqual(['schedule', 'workflow_dispatch']);
        expect(others).toContain('workflows/branch-release-gate.yml');
        expect(others.filter((file) => readFileSync(path.join(automationRoot, file), 'utf8').includes(WORKFLOW_NAME)))
            .toEqual([]);
    });

    it('turns red when the check does, in its one job', () => {
        expect(Object.keys(workflow.jobs)).toEqual(['wire-budget-observation']);
        expect([job, ...job.steps].filter((part) => part['continue-on-error'])).toEqual([]);
        expect(job.steps.find(({ run }) => run === 'npm run perf:wire:budgets')).toBeDefined();
        expect(job.steps.find(({ name }) => name === 'Publish the verdict')?.if).toBe('${{ always() }}');
    });

    it('publishes the report the check writes, and says "not measured" when it wrote none', () => {
        const missing = publishVerdict();
        expect(missing.summary).toContain('NOT MEASURED');
        expect(missing.stdout).toMatch(/^::warning title=Wire budget NOT MEASURED::/u);

        rmSync(path.join(workingDirectory, 'step-summary.md'));
        mkdirSync(path.join(workingDirectory, WIRE_FIGURES_DIRECTORY), { recursive: true });
        writeFileSync(
            path.join(workingDirectory, WIRE_FIGURES_DIRECTORY, WIRE_BUDGET_REPORT_NAME),
            '## within: a budget\n'
        );
        expect(publishVerdict()).toEqual({ summary: '## within: a budget\n', stdout: '' });
    });

    it('keeps the figures of every run, also of a red one, and nothing else, for two weeks', () => {
        const uploads = job.steps.filter(({ uses }) => uses?.startsWith('actions/upload-artifact@'));

        expect(uploads.map((step) => [step.if, step.with?.path, step.with?.['retention-days']])).toEqual([
            ['${{ always() }}', WIRE_FIGURES_DIRECTORY, 14]
        ]);
    });
});
