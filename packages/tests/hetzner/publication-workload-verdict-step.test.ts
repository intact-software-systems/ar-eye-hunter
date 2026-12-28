import { load } from 'js-yaml';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import type { TestContext } from 'vitest';

import { runOwnedTestProcess } from './owned-test-process.ts';

interface RunnerStep {
    readonly name?: string;
    readonly if?: string;
    readonly run?: string;
}

const repoRoot = path.resolve(__dirname, '../../..');
const STEP_NAME = 'Judge publication workload run';

async function readRunnerSteps(): Promise<readonly RunnerStep[]> {
    const text = await readFile(path.join(repoRoot, '.github/workflows/hetzner-distributed-recipe-runner.yml'), 'utf8');
    return (load(text) as { readonly jobs: { readonly run: { readonly steps: readonly RunnerStep[]; }; }; }).jobs.run.steps;
}

/** The materialization's own lines on the family, under the shell options the step sets. */
async function readManifestFamilyScript(): Promise<string> {
    const lines = ((await readRunnerSteps()).find(({ name }) => name === 'Materialize run manifest')?.run ?? '').split('\n');
    const first = lines.findIndex((line) => line.includes('manifest_family'));
    const last = lines.findLastIndex((line) => line.includes('manifest_family') || line.includes('.metadata.family'));
    return [lines[0], ...lines.slice(first, last + 1), 'true'].join('\n');
}

interface VerdictCommand {
    readonly exitCode: number;
    /** The files it leaves in its output directory. */
    readonly writes: readonly string[];
    /** The files an earlier command left there. */
    readonly stale: readonly string[];
}

const VERDICT_FILES = ['publication-workload-verdict.md', 'publication-workload-verdict.json'];
// Exit 1 is also a session back too late or a replica that did not come back, and exit 2 also a run that is void.
const FAILED = '::error title=Publication workload failed::The run does not meet every condition of a pass; ';
const NOT_JUDGED = '::error title=Publication workload neither passed nor failed::The run has to be judged again or run again; ';
const ANALYSIS_DIRECTORY = '.artifacts/hetzner-distributed/run-1/analysis';

async function createStepDirectory(): Promise<string> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-verdict-step-'));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    await mkdir(path.join(directory, 'bin'));
    return directory;
}

/** Runs the step's own script with an `npx` that writes and exits as the verdict command would. */
async function runJudgeStep(context: TestContext, { exitCode, writes, stale }: VerdictCommand) {
    const script = (await readRunnerSteps()).find(({ name }) => name === STEP_NAME)?.run ?? '';
    const directory = await createStepDirectory();
    await mkdir(path.join(directory, ANALYSIS_DIRECTORY), { recursive: true });
    for (const file of stale) {
        await writeFile(path.join(directory, ANALYSIS_DIRECTORY, file), 'stale\n');
    }
    await writeFile(
        path.join(directory, 'bin/npx'),
        '#!/usr/bin/env bash\nprintf \'%s\\n\' "$@" > "${ARGS_FILE}"\nout="${@: -1}"\n' +
            'for file in ${VERDICT_FILES}; do mkdir -p "${out}"; echo "the verdict" > "${out}/${file}"; done\n' +
            'exit "${VERDICT_EXIT_CODE}"\n'
    );
    await chmod(path.join(directory, 'bin/npx'), 0o755);
    const summaryFile = path.join(directory, 'step-summary.md');
    const argsFile = path.join(directory, 'args');
    const outcome = await runOwnedTestProcess(context, {
        executable: 'bash',
        args: ['-c', script],
        options: {
            cwd: directory,
            env: {
                PATH: `${path.join(directory, 'bin')}:${process.env.PATH}`,
                DISTRIBUTED_RUN_ID: 'run-1',
                MANIFEST_PATH: '/runner/rallar-distributed-manifest.json',
                GITHUB_STEP_SUMMARY: summaryFile,
                ARGS_FILE: argsFile,
                VERDICT_FILES: writes.join(' '),
                VERDICT_EXIT_CODE: String(exitCode)
            }
        }
    }).then(({ stdout }) => ({ code: 0, stdout }), (error) => ({ code: error.code as number, stdout: error.stdout as string }));
    return {
        ...outcome,
        summary: await readFile(summaryFile, 'utf8').catch(() => ''),
        args: (await readFile(argsFile, 'utf8')).trim().split('\n'),
        analysis: await readdir(path.join(directory, ANALYSIS_DIRECTORY))
    };
}

describe('the publication workload verdict step of the distributed recipe runner', () => {
    it('runs for the family alone, whatever the run or its artifacts came to, before the analysis is uploaded', async () => {
        const steps = await readRunnerSteps();
        const judge = steps.findIndex(({ name }) => name === STEP_NAME);
        expect(steps[judge]?.if).toBe(
            'always() && inputs.operator_phase != \'prepare\' && ' +
                'steps.manifest_materialization.outputs.manifest_family == \'publication-workload\''
        );
        expect(judge).toBeGreaterThan(steps.findIndex(({ name }) => name === 'Analyze distributed artifacts'));
        const later = steps.slice(judge + 1);
        expect(later[0]?.name).toBe('Upload distributed analysis');
        // A failed verdict fails the job, and every later step still uploads, reports and stops the browsers.
        expect(later.every((step) => step.if?.startsWith('always()'))).toBe(true);
    });

    it.for([0, 1, 2])('exits 2 and announces no failure when the command exits %s and wrote no summary', async (exitCode, context) => {
        const outcome = await runJudgeStep(context, { exitCode, writes: [], stale: [] });
        expect(outcome.code).toBe(2);
        expect(outcome.stdout).toContain(`${NOT_JUDGED}no verdict was written, see this step's log.`);
        expect(outcome.stdout).not.toContain('Publication workload failed');
        expect(outcome.stdout).not.toContain('publication-workload-verdict.json');
        expect(outcome.summary).toBe('');
    });

    it('publishes no verdict an earlier command left, and leaves the rest of the analysis', async (context) => {
        const outcome = await runJudgeStep(context, {
            exitCode: 0,
            writes: [],
            stale: [...VERDICT_FILES, 'publication-workload-figures.json', 'summary.json']
        });
        expect(outcome).toMatchObject({ code: 2, summary: '', analysis: ['summary.json'] });
    });

    it.for([
        { manifest: '{"metadata":{"family":"publication-workload"}}', code: 0, output: 'manifest_family=publication-workload' },
        { manifest: '{"metadata":{}}', code: 0, output: 'manifest_family=' },
        { manifest: '{"metadata":', code: undefined, output: undefined }
    ])('gives the family the step runs on from $manifest, and stops where it cannot be read', async ({ manifest, code, output }, context) => {
        const directory = await createStepDirectory();
        const outputFile = path.join(directory, 'output');
        await writeFile(path.join(directory, 'manifest.json'), manifest);
        const outcome = await runOwnedTestProcess(context, {
            executable: 'bash',
            args: ['-c', await readManifestFamilyScript()],
            options: { env: { PATH: process.env.PATH, GITHUB_OUTPUT: outputFile, manifest_path: path.join(directory, 'manifest.json') } }
        }).then(() => ({ code: 0 }), () => ({ code: undefined }));
        expect(outcome.code).toBe(code);
        const outputs = await readFile(outputFile, 'utf8').catch(() => '');
        expect(outputs.split('\n').find((line) => line.startsWith('manifest_family'))).toBe(output);
    });

    it.for([
        { exitCode: 0, annotation: undefined },
        { exitCode: 1, annotation: `${FAILED}see publication-workload-verdict.json.` },
        { exitCode: 2, annotation: `${NOT_JUDGED}see publication-workload-verdict.json.` }
    ])('exits $exitCode with the verdict command and publishes its summary', async ({ exitCode, annotation }, context) => {
        const outcome = await runJudgeStep(context, { exitCode, writes: VERDICT_FILES, stale: [] });
        expect(outcome.code).toBe(exitCode);
        expect(outcome.summary).toBe('the verdict\n');
        expect(outcome.stdout.includes('::error')).toBe(annotation !== undefined);
        expect(outcome.stdout).toContain(annotation ?? '');
        expect(outcome.args).toEqual([
            'tsx',
            'apps/rallar-black-box/scripts/publication-workload-verdict/write-publication-workload-verdict.ts',
            '--artifact-dir',
            '.artifacts/hetzner-distributed/run-1',
            '--manifest',
            '/runner/rallar-distributed-manifest.json',
            '--out-dir',
            '.artifacts/hetzner-distributed/run-1/analysis'
        ]);
    });
});
