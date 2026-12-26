import { load } from 'js-yaml';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { TestContext } from 'vitest';

import { formatJsonSchemaValidationErrors, validateJsonSchema } from '../../shared-test/rallar-bb-test/schema/json-schema-validation.ts';

import { runOwnedTestProcess } from './owned-test-process.ts';

type WorkflowValues = Readonly<Record<string, string>>;

interface WorkflowStep {
    readonly name: string;
    readonly uses?: string;
    readonly run?: string;
    readonly env?: WorkflowValues;
    readonly with?: Readonly<Record<string, string | number | boolean>>;
}

interface WorkflowJob {
    readonly env?: WorkflowValues;
    readonly steps: readonly WorkflowStep[];
}

interface Workflow {
    readonly env?: WorkflowValues;
    readonly jobs: Readonly<Record<string, WorkflowJob>>;
}

interface CompositeAction {
    readonly runs: { readonly steps: readonly WorkflowStep[]; };
}

export interface WorkflowStepsRun {
    readonly workflow: string;
    readonly job: string;
    /** The steps to run, of the job or of an action it uses, in the job's order; every step when absent. */
    readonly stepNames?: readonly string[];
    /** The value of each `${{ }}` expression the steps use, by its text. An expression without one fails the run. */
    readonly expressions: WorkflowValues;
    readonly cwd: string;
    readonly environment: WorkflowValues;
}

interface StepRun extends WorkflowStepsRun {
    /** The names in `stepNames` that no step has matched yet. */
    readonly pendingNames: Set<string>;
}

const repoRoot = path.resolve(__dirname, '../../..');
const stringMap = { type: 'object', additionalProperties: { type: ['string', 'number', 'boolean'] } };
const stepsSchema = {
    type: 'array',
    items: {
        type: 'object',
        required: ['name'],
        properties: { name: { type: 'string' }, uses: { type: 'string' }, run: { type: 'string' }, env: stringMap, with: stringMap }
    }
};
const actionSchema = {
    type: 'object',
    required: ['runs'],
    properties: { runs: { type: 'object', required: ['steps'], properties: { steps: stepsSchema } } }
};

/** Runs one job's own shell, and that of the repository actions it uses, step by step until one fails. */
export async function runWorkflowSteps(context: TestContext, input: WorkflowStepsRun): Promise<string> {
    const workflow = await readYaml<Workflow>(path.join('.github/workflows', input.workflow), toWorkflowSchema(input.job));
    const job = workflow.jobs[input.job];
    const jobEnvironment = resolveValues({ ...workflow.env, ...job.env }, input.expressions);
    const expressions = {
        ...Object.fromEntries(Object.entries(jobEnvironment).map(([name, value]) => [`env.${name}`, value])),
        ...input.expressions
    };
    const environment = { ...input.environment, ...jobEnvironment };
    const pendingNames = new Set(input.stepNames);
    let output = '';
    for (const step of job.steps) {
        output += await runStep(context, { ...input, expressions, environment, pendingNames }, job, step);
    }
    if (pendingNames.size > 0) {
        throw new Error(`The job has no step named ${[...pendingNames].join(', ')}`);
    }
    return output;
}

async function runStep(context: TestContext, input: StepRun, job: WorkflowJob, step: WorkflowStep): Promise<string> {
    const isSelected = input.stepNames === undefined || input.stepNames.includes(step.name);
    input.pendingNames.delete(step.name);
    if (step.run !== undefined) {
        if (!isSelected) {
            return '';
        }
        const { stdout, stderr } = await runOwnedTestProcess(context, {
            executable: 'bash',
            args: ['-c', step.run],
            options: { cwd: input.cwd, env: { ...input.environment, ...resolveValues(step.env ?? {}, input.expressions) } }
        });
        return stdout + stderr;
    }
    if (step.uses?.startsWith('./') !== true) {
        return '';
    }
    const action = await readYaml<CompositeAction>(path.join(toRepositoryPath(job, step), 'action.yml'), actionSchema);
    const inputs = Object.entries(resolveValues(step.with ?? {}, input.expressions)).map(([name, value]) => [`inputs.${name}`, value]);
    // An action sees its own inputs and the runner, never the job's secrets.
    const expressions = { 'runner.temp': input.expressions['runner.temp'] ?? '', ...Object.fromEntries(inputs) };
    let output = '';
    for (const actionStep of action.runs.steps) {
        output += await runStep(context, { ...input, expressions, stepNames: isSelected ? undefined : input.stepNames }, job, actionStep);
    }
    return output;
}

/**
 * The action's path in the repository. One in the folder of a second checkout needs an earlier step that checks out
 * there the workflow's own commit, so without a `ref`.
 */
function toRepositoryPath(job: WorkflowJob, step: WorkflowStep): string {
    const actionPath = path.normalize(step.uses ?? '');
    if (actionPath.startsWith('.github/actions/')) {
        return actionPath;
    }
    const checkoutPath = job.steps
        .slice(0, job.steps.indexOf(step))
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
                const resolved = expressions[expression];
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
                properties: { [job]: { type: 'object', required: ['steps'], properties: { env: stringMap, steps: stepsSchema } } }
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
