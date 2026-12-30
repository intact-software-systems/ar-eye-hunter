import { load } from 'js-yaml';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestContext } from 'vitest';

import { formatJsonSchemaValidationErrors, validateJsonSchema } from '../../shared-test/rallar-bb-test/schema/json-schema-validation.ts';

import { runOwnedTestProcess } from './owned-test-process.ts';

type WorkflowValues = Readonly<Record<string, string>>;

interface WorkflowStep {
    readonly id?: string;
    readonly name: string;
    readonly uses?: string;
    readonly run?: string;
    readonly shell?: string;
    readonly env?: WorkflowValues;
    readonly with?: Readonly<Record<string, string | number | boolean>>;
}

interface WorkflowJob {
    readonly env?: WorkflowValues;
    readonly outputs?: WorkflowValues;
    readonly steps: readonly WorkflowStep[];
}

interface Workflow {
    readonly env?: WorkflowValues;
    readonly jobs: Readonly<Record<string, WorkflowJob>>;
}

interface CompositeAction {
    readonly inputs?: Readonly<Record<string, { readonly default?: string | number | boolean; }>>;
    readonly outputs?: Readonly<Record<string, { readonly value: string; }>>;
    readonly runs: { readonly steps: readonly WorkflowStep[]; };
}

export interface WorkflowStepsRun {
    readonly workflow: string;
    readonly job: string;
    /** The steps to run, of the job or of an action it uses, in the job's order; every step when absent. */
    readonly stepNames?: readonly string[];
    /**
     * The value of each `${{ }}` expression the steps use, by its text. An expression without one fails the run, except
     * what the run itself gives: `env` of the workflow and the job, and the outputs of steps, empty when there are none.
     */
    readonly expressions: WorkflowValues;
    readonly cwd: string;
    readonly environment: WorkflowValues;
}

export interface WorkflowJobRun {
    readonly output: string;
    /** The job's own `outputs`, resolved from what its steps wrote. */
    readonly jobOutputs: WorkflowValues;
}

interface StepRun extends WorkflowStepsRun {
    /** The names in `stepNames` that no step has matched yet. */
    readonly pendingNames: Set<string>;
    readonly jobSteps: readonly WorkflowStep[];
}

interface StepResult {
    readonly output: string;
    readonly outputs: WorkflowValues;
}

const repoRoot = path.resolve(__dirname, '../../..');
const stepValuePattern = /^steps\.[\w-]+\.(?:outcome|outputs\.[\w-]+)$/u;
const stringMap = { type: 'object', additionalProperties: { type: ['string', 'number', 'boolean'] } };
const stepsSchema = {
    type: 'array',
    items: {
        type: 'object',
        required: ['name'],
        properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            uses: { type: 'string' },
            run: { type: 'string' },
            shell: { type: 'string' },
            env: stringMap,
            with: stringMap
        }
    }
};
const actionSchema = {
    type: 'object',
    required: ['runs'],
    properties: { runs: { type: 'object', required: ['steps'], properties: { steps: stepsSchema } } }
};

/** Runs one job's own shell, and that of the repository actions it uses, step by step until one fails. */
export async function runWorkflowSteps(context: TestContext, input: WorkflowStepsRun): Promise<string> {
    const { output } = await runJobSteps(context, input, await readWorkflowJob(input));
    return output;
}

/** Runs the steps as `runWorkflowSteps` does and resolves the job's outputs from what they wrote. */
export async function runWorkflowJob(context: TestContext, input: WorkflowStepsRun): Promise<WorkflowJobRun> {
    const job = await readWorkflowJob(input);
    const { output, outputs } = await runJobSteps(context, input, job);
    return { output, jobOutputs: resolveValues(job.outputs ?? {}, { ...input.expressions, ...outputs }) };
}

async function readWorkflowJob(input: WorkflowStepsRun): Promise<WorkflowJob> {
    const workflow = await readYaml<Workflow>(path.join('.github/workflows', input.workflow), toWorkflowSchema(input.job));
    const job = workflow.jobs[input.job];
    return { ...job, env: { ...workflow.env, ...job.env } };
}

async function runJobSteps(context: TestContext, input: WorkflowStepsRun, job: WorkflowJob): Promise<StepResult> {
    const jobEnvironment = resolveValues(job.env ?? {}, input.expressions);
    const environmentExpressions = Object.fromEntries(Object.entries(jobEnvironment).map(([name, value]) => [`env.${name}`, value]));
    const pendingNames = new Set(input.stepNames);
    const result = await runSteps(
        context,
        {
            ...input,
            expressions: { ...environmentExpressions, ...input.expressions },
            environment: { ...input.environment, ...jobEnvironment },
            pendingNames,
            jobSteps: job.steps
        },
        job.steps
    );
    if (pendingNames.size > 0) {
        throw new Error(`The job has no step named ${[...pendingNames].join(', ')}`);
    }
    return result;
}

/** Runs the steps of a job, or of an action it uses, and returns their outputs as `steps` expressions. */
async function runSteps(context: TestContext, input: StepRun, steps: readonly WorkflowStep[]): Promise<StepResult> {
    let output = '';
    let outputs: WorkflowValues = {};
    for (const step of steps) {
        const result = await runStep(context, { ...input, expressions: { ...input.expressions, ...outputs } }, step);
        output += result.output;
        outputs = { ...outputs, ...toStepExpressions(input, step, result.outputs) };
    }
    return { output, outputs };
}

function toStepExpressions(input: StepRun, step: WorkflowStep, outputs: WorkflowValues): WorkflowValues {
    if (step.id === undefined) {
        return {};
    }
    const isSelected = input.stepNames === undefined || input.stepNames.includes(step.name);
    return {
        [`steps.${step.id}.outcome`]: isSelected ? 'success' : 'skipped',
        ...Object.fromEntries(Object.entries(outputs).map(([name, value]) => [`steps.${step.id}.outputs.${name}`, value]))
    };
}

async function runStep(context: TestContext, input: StepRun, step: WorkflowStep): Promise<StepResult> {
    const isSelected = input.stepNames === undefined || input.stepNames.includes(step.name);
    input.pendingNames.delete(step.name);
    if (step.run !== undefined) {
        return isSelected ? await runShell(context, input, step) : { output: '', outputs: {} };
    }
    if (step.uses?.startsWith('./') !== true) {
        return { output: '', outputs: {} };
    }
    const actionPath = toRepositoryPath(input.jobSteps, step);
    const action = await readYaml<CompositeAction>(path.join(actionPath, 'action.yml'), actionSchema);
    const environment = { ...input.environment, GITHUB_ACTION_PATH: path.join(repoRoot, actionPath) };
    const defaults = Object.entries(action.inputs ?? {})
        .flatMap(([name, declared]) => declared.default === undefined ? [] : [[name, String(declared.default)]]);
    const values = { ...Object.fromEntries(defaults), ...resolveValues(step.with ?? {}, input.expressions) };
    const inputs = Object.entries(values).map(([name, value]) => [`inputs.${name}`, value]);
    // An action sees its own inputs, steps and the runner, never the job's secrets.
    const expressions = { 'runner.temp': input.expressions['runner.temp'] ?? '', ...Object.fromEntries(inputs) };
    const { output, outputs } = await runSteps(
        context,
        { ...input, environment, expressions, stepNames: isSelected ? undefined : input.stepNames },
        action.runs.steps
    );
    const declaredOutputs = Object.fromEntries(Object.entries(action.outputs ?? {}).map(([name, declared]) => [name, declared.value]));
    return { output, outputs: resolveValues(declaredOutputs, { ...expressions, ...outputs }) };
}

/** Runs one script with the flags GitHub gives its shell: `pipefail` only where the step names `bash`. */
async function runShell(context: TestContext, input: StepRun, step: WorkflowStep): Promise<StepResult> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-workflow-step-'));
    try {
        const outputFile = path.join(directory, 'output');
        await writeFile(outputFile, '');
        const { stdout, stderr } = await runOwnedTestProcess(context, {
            executable: 'bash',
            args: [...(step.shell === 'bash' ? ['--noprofile', '--norc', '-eo', 'pipefail'] : ['-e']), '-c', step.run ?? ''],
            options: {
                cwd: input.cwd,
                env: { ...input.environment, ...resolveValues(step.env ?? {}, input.expressions), GITHUB_OUTPUT: outputFile }
            }
        });
        return { output: stdout + stderr, outputs: decodeStepOutputs(await readFile(outputFile, 'utf8')) };
    }
    finally {
        await rm(directory, { recursive: true, force: true });
    }
}

function decodeStepOutputs(text: string): WorkflowValues {
    return Object.fromEntries(
        text.split('\n').filter((line) => line !== '').map((line) => {
            const separator = line.indexOf('=');
            if (separator < 1) {
                throw new Error(`Not a name=value output: ${line}`);
            }
            return [line.slice(0, separator), line.slice(separator + 1)];
        })
    );
}

/**
 * The action's path in the repository. One in the folder of a second checkout needs an earlier step that checks out
 * there the workflow's own commit, so without a `ref`.
 */
function toRepositoryPath(jobSteps: readonly WorkflowStep[], step: WorkflowStep): string {
    const actionPath = path.normalize(step.uses ?? '');
    if (actionPath.startsWith('.github/actions/')) {
        return actionPath;
    }
    const checkoutPath = jobSteps
        .slice(0, jobSteps.indexOf(step))
        .filter((candidate) => candidate.uses?.startsWith('actions/checkout@') && candidate.with?.ref === undefined)
        .map((candidate) => candidate.with?.path)
        .find((candidate) => typeof candidate === 'string' && actionPath.startsWith(`${candidate}/`));
    if (checkoutPath === undefined) {
        throw new Error(`No earlier step checks out ${step.uses} at the workflow's own commit`);
    }
    return path.relative(String(checkoutPath), actionPath);
}

function resolveValues(values: Readonly<Record<string, string | number | boolean>>, expressions: WorkflowValues): WorkflowValues {
    return Object.fromEntries(
        Object.entries(values).map(([name, value]) => [
            name,
            String(value).replace(/\$\{\{\s*(.+?)\s*\}\}/g, (_match, expression: string) => {
                const resolved = expressions[expression] ?? (stepValuePattern.test(expression) ? '' : undefined);
                if (resolved === undefined) {
                    throw new Error(`No value was given for ${expression}`);
                }
                return resolved;
            })
        ])
    );
}

function toWorkflowSchema(job: string): object {
    return {
        type: 'object',
        required: ['jobs'],
        properties: {
            env: stringMap,
            jobs: {
                type: 'object',
                required: [job],
                properties: { [job]: { type: 'object', required: ['steps'], properties: { env: stringMap, outputs: stringMap, steps: stepsSchema } } }
            }
        }
    };
}

async function readYaml<T>(file: string, schema: object): Promise<T> {
    const document = load(await readFile(path.join(repoRoot, file), 'utf8'));
    const validation = validateJsonSchema(schema, document);
    if (!validation.ok) {
        throw new Error(`${file}: ${formatJsonSchemaValidationErrors(validation.errors)}`);
    }
    return document as T;
}
