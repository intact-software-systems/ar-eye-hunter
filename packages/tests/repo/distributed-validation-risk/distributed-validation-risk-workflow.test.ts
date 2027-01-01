import { load } from 'js-yaml';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TestContext } from 'vitest';

import { runWorkflowSteps } from '../../hetzner/run-workflow-steps.ts';

const repoRoot = path.resolve(__dirname, '../../../..');
const workflowPath = path.join(
    repoRoot,
    '.github/workflows/hetzner-supported-distributed-manifests.yml'
);

interface WorkflowStep {
    readonly if?: string;
    readonly uses?: string;
    readonly with?: Readonly<Record<string, boolean | number | string>>;
    readonly name?: string;
    readonly run?: string;
}

interface WorkflowJob {
    readonly if?: string;
    readonly name?: string;
    readonly needs?: string | readonly string[];
    readonly outputs?: Readonly<Record<string, string>>;
    readonly ['runs-on']?: string;
    readonly steps?: readonly WorkflowStep[];
    readonly strategy?: {
        readonly 'fail-fast': boolean;
        readonly 'max-parallel': number;
        readonly matrix: Readonly<Record<string, readonly Readonly<Record<string, string>>[]>>;
    };
    readonly uses?: string;
    readonly with?: Readonly<Record<string, boolean | number | string>>;
}

interface WorkflowDocument {
    readonly on: {
        readonly push: Readonly<Record<string, readonly string[]>>;
        readonly workflow_dispatch: null;
    };
    readonly jobs: Readonly<Record<string, WorkflowJob>>;
}

function readWorkflow(): WorkflowDocument {
    return load(readFileSync(workflowPath, 'utf8')) as WorkflowDocument;
}

/** Runs the result job's own shell with what the jobs before it gave. */
async function conclude(
    context: TestContext,
    scenario: { readonly selected: string; readonly rolloutOnly: string; readonly held?: string; readonly results: readonly string[]; }
): Promise<{ readonly output: string; readonly summary: string; }> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-risk-conclusion-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const summaryFile = path.join(directory, 'summary');
    const [preflight, prepare, run] = scenario.results;
    const output = await runWorkflowSteps(context, {
        workflow: path.basename(workflowPath),
        job: 'distributed-validation-result',
        stepNames: ['Conclude distributed validation'],
        expressions: {
            'needs.selection.outputs.selected': scenario.selected,
            'needs.selection.outputs.compare_outcome': scenario.selected === 'true' ? 'skipped' : 'success',
            'needs.selection.outputs.rollout_only': scenario.rolloutOnly,
            'needs.selection.outputs.rollout_reason': 'The reason given.',
            'needs.selection.result': 'success',
            'needs.preflight.result': preflight,
            'needs.prepare.result': prepare,
            'needs.prepare.outputs.held': scenario.held ?? 'false',
            'needs.run.result': run,
            // Of the step before, which is not run here.
            'github.sha': 'f'.repeat(40)
        },
        cwd: repoRoot,
        environment: { PATH: process.env.PATH ?? '', GITHUB_STEP_SUMMARY: summaryFile }
    });
    return { output, summary: await readFile(summaryFile, 'utf8') };
}

describe('risk-scoped supported Hetzner workflow', () => {
    it('selects before every expensive job and retains manual dispatch', () => {
        const workflow = readWorkflow();

        expect(workflow.on).toEqual({
            push: {
                branches: ['main'],
                'paths-ignore': ['performance-observations/**']
            },
            workflow_dispatch: null
        });
        expect(workflow.jobs.selection).toMatchObject({
            name: 'Select distributed validation',
            'runs-on': 'ubuntu-24.04',
            outputs: {
                selected: '${{ steps.selection.outputs.selected }}',
                reason_code: '${{ steps.selection.outputs.reason_code }}',
                reason: '${{ steps.selection.outputs.reason }}',
                attempt: '${{ github.run_attempt }}'
            }
        });
        // The comparison with the running build reads commits from before this push.
        expect(workflow.jobs.selection.steps?.[0].with).toEqual({ 'fetch-depth': 0 });
        expect(workflow.jobs.preflight).toMatchObject({
            needs: 'selection',
            if: 'needs.selection.outputs.selected == \'true\' || needs.selection.outputs.rollout_only == \'true\''
        });
        expect(workflow.jobs.prepare).toMatchObject({
            needs: ['selection', 'preflight'],
            // "Re-run failed jobs" keeps the decision of the first attempt, and the API can run a newer commit since.
            if: '(needs.selection.outputs.selected == \'true\' || (needs.selection.outputs.rollout_only == \'true\' && ' +
                'needs.selection.outputs.attempt == github.run_attempt)) && needs.preflight.result == \'success\''
        });
        expect(workflow.jobs.run).toMatchObject({
            needs: ['selection', 'prepare'],
            if: 'needs.selection.outputs.selected == \'true\' && needs.prepare.result == \'success\' && needs.prepare.outputs.held != \'true\''
        });
    });

    it('asks about the API only for a push without a selected test, which a selected one and a run by hand roll out anyway', () => {
        const step = readWorkflow().jobs.selection.steps?.find((candidate) => candidate.name === 'Compare the API with this commit');

        expect(step?.if).toBe(
            'github.event_name == \'push\' && steps.selection.outputs.selected == \'false\' && vars.API_SERVER_AUTOMATIC_UPDATE != \'off\''
        );
    });

    it('confirms from outside that the API runs the commit when no manifest does', () => {
        const step = readWorkflow().jobs['distributed-validation-result'].steps?.find(
            (candidate) => candidate.name === 'Confirm the API runs this commit'
        );

        expect(step).toMatchObject({
            if: 'needs.selection.outputs.rollout_only == \'true\' && needs.prepare.result == \'success\' && needs.prepare.outputs.held != \'true\'',
            uses: './.github/actions/confirm-running-build',
            with: { 'build-urls': 'https://api.rallar.intactss.com/api/time', commit: '${{ github.sha }}' }
        });
    });

    it('has one always-visible result that distinguishes no-risk skip from failures', () => {
        const workflow = readWorkflow();
        const result = workflow.jobs['distributed-validation-result'];

        expect(result).toMatchObject({
            name: 'Run Hetzner Supported Distributed Manifests result',
            needs: ['selection', 'preflight', 'prepare', 'run'],
            if: 'always()',
            'runs-on': 'ubuntu-24.04'
        });
        expect(result.steps).toContainEqual(
            expect.objectContaining({
                name: 'Conclude distributed validation',
                run: expect.stringContaining('node scripts/hosted-rallar/distributed-validation-risk.mjs conclude')
            })
        );
    });

    it('gives the classifier the pushed range', () => {
        const selectionRun = readWorkflow().jobs.selection.steps?.find(
            (step) => step.name === 'Classify distributed validation risk'
        )?.run;

        expect(selectionRun).toContain('--event-name "$EVENT_NAME"');
        expect(selectionRun).toContain('--base "$BASE"');
        expect(selectionRun).toContain('--head "$HEAD"');
    });

    it.for([
        {
            selected: 'false',
            rolloutOnly: 'true',
            results: ['success', 'success', 'skipped'],
            sentence: 'The API was rolled out at this commit and states it. No manifest ran against it.'
        },
        {
            selected: 'false',
            rolloutOnly: 'false',
            results: ['skipped', 'skipped', 'skipped'],
            sentence: 'Nothing ran on the servers: no manifest was selected and the API was not rolled out. The reason given.'
        }
    ])('states on the page and in the summary of the run what it did: rollout alone $rolloutOnly', async (scenario, context) => {
        const { output, summary } = await conclude(context, scenario);

        expect(output).toBe(`::notice title=What this run did::${scenario.sentence}\n`);
        expect(summary).toBe(`### What this run did\n\n${scenario.sentence}\n`);
    });

    it.for([{ selected: 'true', rolloutOnly: '' }, { selected: 'false', rolloutOnly: 'true' }])(
        'stays green and claims neither a rollout nor a test while API rollouts are on hold: selected $selected',
        async (decided, context) => {
            const { summary } = await conclude(context, { ...decided, held: 'true', results: ['success', 'success', 'skipped'] });

            expect(summary).toContain('API rollouts are on hold, so nothing was rolled out and no manifest ran.');
        }
    );

    it('fails a run that tested something while API rollouts are on hold', async (context) => {
        await expect(conclude(context, { selected: 'true', rolloutOnly: '', held: 'true', results: ['success', 'success', 'success'] }))
            .rejects.toMatchObject({ code: 1 });
    });

    it('fails a run whose rollout failed, and says how to try again', async (context) => {
        await expect(conclude(context, { selected: 'false', rolloutOnly: 'true', results: ['success', 'failure', 'skipped'] }))
            .rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('run all jobs of the newest run on main again') });
    });

    it('warns on every run, also a red one, while the automatic update of the API is switched off', async (context) => {
        const step = readWorkflow().jobs['distributed-validation-result'].steps?.find(
            (candidate) => candidate.name === 'Warn that the automatic update is off'
        );
        expect(step).toMatchObject({
            if: 'always() && vars.API_SERVER_AUTOMATIC_UPDATE == \'off\''
        });
        const directory = await mkdtemp(path.join(tmpdir(), 'rallar-update-off-'));
        context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
        const summaryFile = path.join(directory, 'summary');

        const output = await runWorkflowSteps(context, {
            workflow: path.basename(workflowPath),
            job: 'distributed-validation-result',
            stepNames: ['Warn that the automatic update is off'],
            expressions: { 'github.sha': 'f'.repeat(40) },
            cwd: repoRoot,
            environment: { PATH: process.env.PATH ?? '', GITHUB_STEP_SUMMARY: summaryFile }
        });

        expect(output).toMatch(/^::warning title=The automatic update of the API is OFF::.*API_SERVER_AUTOMATIC_UPDATE/);
        expect(await readFile(summaryFile, 'utf8')).toContain('The automatic update of the API is OFF');
    });

    it('keeps the supported matrix and reusable runner inputs unchanged', () => {
        const workflow = readWorkflow();

        expect(workflow.jobs.run.strategy).toEqual({
            'fail-fast': false,
            'max-parallel': 1,
            matrix: {
                include: [
                    {
                        manifest_id: '01-health-2-agent',
                        manifest_path: 'apps/rallar-black-box/manifests/hetzner/01-health-2-agent.json'
                    },
                    {
                        manifest_id: '02-composite-evidence-2-agent',
                        manifest_path: 'apps/rallar-black-box/manifests/hetzner/02-composite-evidence-2-agent.json'
                    },
                    {
                        manifest_id: '03-rtc-smoke-2-agent',
                        manifest_path: 'apps/rallar-black-box/manifests/hetzner/03-rtc-smoke-2-agent.json'
                    },
                    {
                        manifest_id: '04-provider-parity-2-agent',
                        manifest_path: 'apps/rallar-black-box/manifests/hetzner/04-provider-parity-2-agent.json'
                    },
                    {
                        manifest_id: '05a-rtc-realtime-stability-2-agent-5s',
                        manifest_path: 'apps/rallar-black-box/manifests/hetzner/05a-rtc-realtime-stability-2-agent-5s.json'
                    }
                ]
            }
        });
        expect(workflow.jobs.prepare.uses).toBe(
            './.github/workflows/hetzner-distributed-recipe-runner.yml'
        );
        expect(workflow.jobs.run.uses).toBe(
            './.github/workflows/hetzner-distributed-recipe-runner.yml'
        );
        expect(workflow.jobs.prepare.with).toMatchObject({
            operator_phase: 'prepare',
            rollout_before_run: true,
            install_playwright: true,
            wait_for_agents: false,
            stop_after_run: false
        });
        expect(workflow.jobs.run.with).toMatchObject({
            operator_phase: 'run',
            rollout_before_run: false,
            install_playwright: false,
            wait_for_agents: true,
            stop_after_run: true
        });
    });
});
