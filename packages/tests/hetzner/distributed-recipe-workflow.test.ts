import { load } from 'js-yaml';
import {
    chmod,
    copyFile,
    cp,
    mkdir,
    mkdtemp,
    readdir,
    readFile,
    rename,
    rm,
    stat,
    writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
    describe,
    expect,
    it,
    onTestFinished
} from 'vitest';
import type { TestContext } from 'vitest';

import { createHetznerDistributedManifestCatalog } from '../../../apps/rallar-black-box/src/create-hetzner-distributed-manifest-catalog.ts';
import { decodeDistributedRunManifest, toDistributedRunManifestValidationText } from '../../shared-test/rallar-bb-test/distributed-run-validation.ts';
import type { RallarBlackBoxDistributedGroupRef } from '../../shared-test/rallar-bb-test/distributed-run.ts';
import {
    formatJsonSchemaValidationErrors,
    validateJsonSchema,
    type JsonSchema
} from '../../shared-test/rallar-bb-test/schema/json-schema-validation.ts';

import { runOwnedTestProcess, type OwnedTestProcessOutcome } from './owned-test-process.ts';

interface GhDispatchFixtureInput {
    readonly label: string;
    /** Absent for refusal tests that record every invocation, including secret discovery. */
    readonly secretResponses?: { readonly repository: readonly string[]; readonly environment: readonly string[]; };
    /** Absent when the fixture uses the operating system temporary directory. */
    readonly parentDirectory?: string;
}

interface GhDispatchFixture {
    readonly directory: string;
    readonly argsFile: string;
    readonly environment: NodeJS.ProcessEnv;
}

interface WorkflowConcurrency {
    readonly group: string;
    readonly 'cancel-in-progress': boolean;
    /** Absent for independent callers using the native Actions queue policy. */
    readonly queue?: string;
}

interface WorkflowStep {
    readonly env?: Readonly<Record<string, string>>;
    readonly id?: string;
    readonly name?: string;
    readonly if?: string;
    readonly run?: string;
    readonly uses?: string;
    readonly with?: Readonly<Record<string, string | number | boolean>>;
}

interface WorkflowJob {
    readonly needs?: string | readonly string[];
    readonly strategy?: WorkflowMatrixStrategy;
    readonly steps?: readonly WorkflowStep[];
    readonly uses?: string;
    readonly secrets?: string;
    readonly with?: Readonly<Record<string, string | number | boolean>>;
}

interface WorkflowMatrixStrategy {
    readonly matrix: { readonly include: readonly { readonly manifest_id: string; readonly manifest_path: string; }[]; } | { readonly shard: string; };
    readonly 'fail-fast': boolean;
    readonly 'max-parallel': number | string;
}

interface WorkflowInput {
    /** Native Actions input defaults apply when these declarations are absent. */
    readonly default?: string | number | boolean;
    readonly required?: boolean;
}

interface WorkflowInputTrigger {
    readonly inputs?: Readonly<Record<string, WorkflowInput>>;
}

interface WorkflowDocument {
    readonly on: {
        readonly workflow_dispatch?: WorkflowInputTrigger | null;
        readonly workflow_call?: WorkflowInputTrigger | null;
        readonly push?: { readonly branches?: readonly string[]; readonly paths?: readonly string[]; };
    };
    readonly concurrency?: WorkflowConcurrency;
    readonly jobs: Readonly<Record<string, WorkflowJob>>;
}

interface WorkflowMaterializationInput {
    readonly directory: string;
    readonly sourcePath: string;
    readonly group: RallarBlackBoxDistributedGroupRef;
    /** Absent when no operator input was supplied. */
    readonly rtcCaptureMode?: string;
}

interface WorkflowDefaultsInput {
    readonly directory: string;
    readonly manifest: unknown;
    /** Absent when exercising manifest-derived/default inputs. */
    readonly overrides?: Readonly<Record<string, string>>;
}

interface RemoteRecipeFixture {
    readonly directory: string;
    readonly controllerDirectory: string;
    readonly effectsPath: string;
    readonly markerPath: string;
    readonly manifestPath: string;
}

interface RemoteRecipeScenario {
    readonly phase: 'full' | 'prepare' | 'run';
    readonly agentSource: 'hetzner' | 'external' | 'mixed';
    readonly rollout: boolean;
    readonly sourceHash: string;
    readonly topology: Readonly<Record<string, string>>;
    readonly recipeExit: number;
    /** Server timing selection and the API env file the controller reads it back from. */
    readonly serverTiming?: Readonly<{ requested: string; apiEnvFile: string; }>;
    /** Absent when the control server accepts the run's manifest. */
    readonly rolloutExit?: number;
    readonly manifestCheckExit?: number;
}

const repoRoot = path.resolve(__dirname, '../../..');
const dispatchScriptPath = path.join(repoRoot, 'scripts/hosted-rallar/dispatch-distributed-recipe.sh');

const healthManifestPath = 'apps/rallar-black-box/manifests/hetzner/01-health-2-agent.json';

function recommendedTerminalTimeoutSecondsOf(manifestName: string): number | undefined {
    const recommended = createHetznerDistributedManifestCatalog()
        .find((entry) => entry.filePath.endsWith(`/${manifestName}.json`))
        ?.manifest.metadata.recommendedTerminalTimeoutSeconds;
    return typeof recommended === 'number' ? recommended : undefined;
}

/** The run phase records its start as a journalctl epoch and exports both service journals from it on exit. */
const runJournalExportEffect = expect.stringMatching(
    /^journals\|--since @\d{10} --output-dir \/tmp\/rallar-distributed-operations\/owned-distributed$/
);

const distributedWorkflowPath = '.github/workflows/hetzner-distributed-recipe.yml';

const distributedRunnerWorkflowPath = '.github/workflows/hetzner-distributed-recipe-runner.yml';

const supportedManifestsWorkflowPath = '.github/workflows/hetzner-supported-distributed-manifests.yml';

/** Every server timing the runner can read on the host, by the API environment file that makes it read so. */
const hostApiEnvironments: Readonly<Record<string, string | undefined>> = {
    false: 'RALLAR_TIMING_LOGS=0\n',
    true: 'RALLAR_TIMING_LOGS=1\n',
    unknown: undefined
};

const productionConcurrency = {
    group: 'hetzner-production-distributed-recipe',
    'cancel-in-progress': false,
    queue: 'max'
};

const supportedMainlineManifestPaths = [
    'apps/rallar-black-box/manifests/hetzner/01-health-2-agent.json',
    'apps/rallar-black-box/manifests/hetzner/02-composite-evidence-2-agent.json',
    'apps/rallar-black-box/manifests/hetzner/03-rtc-smoke-2-agent.json',
    'apps/rallar-black-box/manifests/hetzner/04-provider-parity-2-agent.json',
    'apps/rallar-black-box/manifests/hetzner/05a-rtc-realtime-stability-2-agent-5s.json'
];

const workflowInputTriggerSchema: JsonSchema = {
    type: ['object', 'null'],
    properties: {
        inputs: {
            type: 'object',
            additionalProperties: {
                type: 'object',
                properties: { default: { type: ['string', 'number', 'boolean'] }, required: { type: 'boolean' } }
            }
        }
    }
};

const workflowDocumentSchema: JsonSchema = {
    type: 'object',
    required: ['jobs', 'on'],
    properties: {
        on: {
            type: 'object',
            properties: {
                push: {
                    type: 'object',
                    properties: { branches: { type: 'array', items: { type: 'string' } }, paths: { type: 'array', items: { type: 'string' } } }
                },
                workflow_dispatch: workflowInputTriggerSchema,
                workflow_call: workflowInputTriggerSchema
            }
        },
        concurrency: {
            type: 'object',
            required: ['group', 'cancel-in-progress'],
            properties: { group: { type: 'string' }, 'cancel-in-progress': { type: 'boolean' }, queue: { type: 'string' } }
        },
        jobs: {
            type: 'object',
            additionalProperties: {
                type: 'object',
                requiredAnyOf: [{ properties: ['uses', 'steps'], message: 'A job needs its reusable invocation or execution steps.' }],
                properties: {
                    needs: { oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] },
                    uses: { type: 'string' },
                    secrets: { type: 'string' },
                    with: { type: 'object', additionalProperties: { type: ['string', 'number', 'boolean'] } },
                    strategy: {
                        type: 'object',
                        required: ['matrix', 'fail-fast', 'max-parallel'],
                        properties: {
                            'fail-fast': { type: 'boolean' },
                            'max-parallel': { type: ['number', 'string'] },
                            matrix: {
                                oneOf: [
                                    { type: 'object', required: ['shard'], properties: { shard: { type: 'string' } } },
                                    {
                                        type: 'object',
                                        required: ['include'],
                                        properties: {
                                            include: {
                                                type: 'array',
                                                items: {
                                                    type: 'object',
                                                    required: ['manifest_id', 'manifest_path'],
                                                    properties: { manifest_id: { type: 'string' }, manifest_path: { type: 'string' } }
                                                }
                                            }
                                        }
                                    }
                                ]
                            }
                        }
                    },
                    steps: {
                        type: 'array',
                        items: {
                            type: 'object',
                            properties: {
                                name: { type: 'string' },
                                id: { type: 'string' },
                                if: { type: 'string' },
                                run: { type: 'string' },
                                uses: { type: 'string' },
                                with: { type: 'object', additionalProperties: { type: ['string', 'number', 'boolean'] } },
                                env: { type: 'object', additionalProperties: { type: 'string' } }
                            }
                        }
                    }
                }
            }
        }
    }
};

/** Of the controller scripts, those that give a worker its run tokens and start it. */
const startScripts = ['09-start-headless-workers.sh', 'rallar-control-server.sh', 'rallar-headless-worker-env.sh', 'rallar-build-folders.sh'];
const repositorySecretNames = ['HETZNER_HOST', 'HETZNER_USER', 'HETZNER_SSH_PRIVATE_KEY', 'HETZNER_KNOWN_HOSTS'];

const authSecretNames = ['RALLAR_BLACK_BOX_USERNAME', 'RALLAR_BLACK_BOX_PASSWORD'];

const completeSecretResponses = { repository: [...repositorySecretNames, ...authSecretNames], environment: [...repositorySecretNames, ...authSecretNames] };

async function createGhDispatchFixture(input: GhDispatchFixtureInput): Promise<GhDispatchFixture> {
    const directory = await mkdtemp(path.join(input.parentDirectory ?? tmpdir(), input.label));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const argsFile = path.join(directory, 'gh-args.txt');
    const executablePath = path.join(directory, 'gh');
    const responses = input.secretResponses;
    const secretHandler = responses === undefined ? [] : [
        'if [[ "$1 $2" == "secret list" ]]; then',
        '  if [[ "${3:-}" == "--env" ]]; then',
        `    printf "%s\\t%s\\n" ${responses.environment.map((name) => `${name} 2026-06-25T00:00:00Z`).join(' ')}`,
        '  else',
        `    printf "%s\\t%s\\n" ${responses.repository.map((name) => `${name} 2026-06-25T00:00:00Z`).join(' ')}`,
        '  fi',
        '  exit 0',
        'fi'
    ];
    await writeFile(executablePath, ['#!/usr/bin/env bash', ...secretHandler, 'printf "%s\\n" "$@" > "${FAKE_GH_ARGS_FILE}"', ''].join('\n'));
    await chmod(executablePath, 0o755);
    return {
        directory,
        argsFile,
        environment: { TMPDIR: directory, FAKE_GH_ARGS_FILE: argsFile, PATH: `${directory}${path.delimiter}${process.env.PATH ?? ''}` }
    };
}

async function readWorkflow(workflowPath: string): Promise<WorkflowDocument> {
    const value: unknown = load(await readFile(path.join(repoRoot, workflowPath), 'utf8'));
    const validation = validateJsonSchema(workflowDocumentSchema, value);
    if (!validation.ok) {
        throw new Error(formatJsonSchemaValidationErrors(validation.errors));
    }
    return value as WorkflowDocument;
}

async function runWorkflowMaterialization(context: TestContext, input: WorkflowMaterializationInput): Promise<OwnedTestProcessOutcome> {
    const workflow = await readWorkflow(distributedRunnerWorkflowPath);
    const step = workflow.jobs.run.steps?.find((candidate) => candidate.name === 'Materialize run manifest');
    if (!step?.run) {
        throw new Error('Workflow must own its complete materializer body.');
    }
    return await runOwnedTestProcess(context, {
        executable: 'bash',
        args: ['-c', step.run],
        options: {
            cwd: repoRoot,
            env: {
                PATH: process.env.PATH,
                TMPDIR: input.directory,
                RUNNER_TEMP: input.directory,
                GITHUB_OUTPUT: path.join(input.directory, 'outputs.txt'),
                SOURCE_MANIFEST_PATH: input.sourcePath,
                INPUT_AGENT_SOURCE: 'external',
                INPUT_OPERATOR_PHASE: 'prepare',
                INPUT_ROOM_ID: '',
                ...(input.rtcCaptureMode === undefined ? {} : { INPUT_RTC_CAPTURE_MODE: input.rtcCaptureMode }),
                EFFECTIVE_APPLICATION_ID: input.group.applicationId,
                EFFECTIVE_WORKSPACE_ID: input.group.workspaceId,
                CONTROL_RUN_ID: 'owned-control',
                DISTRIBUTED_RUN_ID: 'owned-distributed',
                GITHUB_REPOSITORY: 'literal/owned',
                GITHUB_RUN_ID: 'owned-run',
                GITHUB_RUN_ATTEMPT: '1'
            }
        }
    });
}

async function runWorkflowDefaults(context: TestContext, input: WorkflowDefaultsInput): Promise<OwnedTestProcessOutcome> {
    const step = (await readWorkflow(distributedRunnerWorkflowPath)).jobs.run.steps?.find((candidate) => candidate.name === 'Resolve manifest defaults');
    if (!step?.run) {
        throw new Error('Workflow must own its complete default resolution body.');
    }
    const manifestPath = path.join(input.directory, 'defaults-source.json');
    await writeFile(manifestPath, JSON.stringify(input.manifest));
    return await runOwnedTestProcess(context, {
        executable: 'bash',
        args: ['-c', step.run],
        options: {
            cwd: repoRoot,
            env: {
                PATH: process.env.PATH,
                GITHUB_OUTPUT: path.join(input.directory, 'defaults-output.txt'),
                MANIFEST_PATH: manifestPath,
                INPUT_AGENT_COUNT: '',
                INPUT_ROOM_ID: '',
                INPUT_APPLICATION_ID: '',
                INPUT_WORKSPACE_ID: '',
                INPUT_TERMINAL_TIMEOUT_SECONDS: '',
                INPUT_ROLLOUT_BEFORE_RUN: 'true',
                INPUT_AGENT_SOURCE: 'hetzner',
                INPUT_OPERATOR_PHASE: 'full',
                ...input.overrides
            }
        }
    });
}

/** The inputs a dispatch by the script reaches the runner with: the workflow's defaults under the ones it sent. */
async function readDispatchedInputs(argsFile: string): Promise<ReadonlyMap<string, string>> {
    const declared = (await readWorkflow(distributedWorkflowPath)).on.workflow_dispatch?.inputs ?? {};
    const inputs = new Map(Object.entries(declared).map(([name, input]) => [name, String(input.default ?? '')]));
    for (const argument of (await readFile(argsFile, 'utf8')).trim().split('\n')) {
        const separator = argument.indexOf('=');
        if (separator > 0) {
            inputs.set(argument.slice(0, separator), argument.slice(separator + 1));
        }
    }
    return inputs;
}

/** Which of the server timings a host can be in make the runner's own remote body roll the API out. */
async function readRolloutHostTimings(context: TestContext, inputs: ReadonlyMap<string, string>): Promise<readonly string[]> {
    const rolledOut: string[] = [];
    for (const [timing, apiEnvironment] of Object.entries(hostApiEnvironments)) {
        const fixture = await createRemoteRecipeFixture(context);
        const apiEnvFile = path.join(fixture.directory, 'api-v1.env');
        if (apiEnvironment !== undefined) {
            await writeFile(apiEnvFile, apiEnvironment);
        }
        await runRemoteRecipe(context, fixture, {
            phase: inputs.get('operator_phase') as RemoteRecipeScenario['phase'],
            agentSource: 'external',
            rollout: inputs.get('rollout_before_run') === 'true',
            sourceHash: 'owned-source-hash',
            recipeExit: 0,
            topology: {},
            serverTiming: { requested: inputs.get('server_timing') ?? '', apiEnvFile }
        });
        expect(await readFile(path.join(fixture.directory, 'run-output.txt'), 'utf8')).toContain('exit_code=0\n');
        const effects = await readFile(fixture.effectsPath, 'utf8').catch(() => '');
        if (effects.includes('rollout|')) {
            rolledOut.push(timing);
        }
    }
    return rolledOut;
}

async function createRemoteRecipeFixture(context: TestContext): Promise<RemoteRecipeFixture> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-owned-remote-recipe-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const controllerDirectory = path.join(directory, 'rallar-controller');
    await mkdir(controllerDirectory);
    const fixture = {
        directory,
        controllerDirectory,
        effectsPath: path.join(directory, 'effects.txt'),
        markerPath: path.join(directory, 'prepare.json'),
        manifestPath: path.join(directory, 'materialized.json')
    };
    await writeFile(fixture.manifestPath, '{"materializedIdentity":"prepare"}\n');
    await writeRemoteRecipeControllerPorts(fixture);
    await writeFile(
        path.join(directory, 'remote-boundaries.sh'),
        [
            'cd() { if [[ "$1" == "${HOME}/rallar-controller" ]]; then builtin cd "${OWNED_CONTROLLER_DIRECTORY}"; else builtin cd "$@"; fi; }',
            'source() { if [[ "$1" == /tmp/rallar-distributed-recipe.env ]]; then builtin source "${OWNED_REMOTE_ENV}"; else builtin source "$@"; fi; }',
            'rm() { if [[ "$*" == "-f /tmp/rallar-distributed-recipe.env" ]]; then command rm -f "${OWNED_REMOTE_ENV}"; else command rm "$@"; fi; }'
        ].join('\n')
    );
    const sshPath = path.join(directory, 'ssh');
    await writeFile(
        sshPath,
        [
            '#!/usr/bin/env bash',
            'set -euo pipefail',
            'while [[ "$#" -gt 0 && "$1" != -- ]]; do shift; done',
            'cat > "${OWNED_REMOTE_BODY}"',
            // Execute the remote body as stdin, like production SSH; sourcing it adds a shell function frame around EXIT cleanup.
            '{ printf \'source "%s"\\n\' "${OWNED_REMOTE_BOUNDARIES}"; cat "${OWNED_REMOTE_BODY}"; } | bash --noprofile --norc -s "$@"'
        ].join('\n')
    );
    await chmod(sshPath, 0o755);
    return fixture;
}

/**
 * Delivers the controller scripts to the host with the runner's own step, from a checkout of a revision older than the
 * rule for whether the API restarts. The checkouts beside it hold this repository's files, as the workflow's own commit.
 */
async function deliverOlderControllerScripts(context: TestContext, fixture: RemoteRecipeFixture): Promise<void> {
    const steps = (await readWorkflow(distributedRunnerWorkflowPath)).jobs.run.steps ?? [];
    const checkout = path.join(fixture.directory, 'checkout');
    const checkedOutController = path.join(checkout, 'scripts/hosted-rallar/controller');
    await mkdir(path.dirname(checkedOutController), { recursive: true });
    await rename(fixture.controllerDirectory, checkedOutController);
    await rm(path.join(checkedOutController, 'rallar-api-rollout-cause.sh'));
    await rm(path.join(checkedOutController, 'rallar-public-rollout.sh'));
    await rm(path.join(checkedOutController, 'rallar-control-server.sh'));
    for (const step of steps.filter(({ uses, with: input }) => uses?.startsWith('actions/checkout@') && input?.path !== undefined)) {
        const checkedOutPath = String(step.with?.['sparse-checkout']);
        await cp(path.join(repoRoot, checkedOutPath), path.join(checkout, String(step.with?.path), checkedOutPath), { recursive: true });
        // The journal export is a boundary of these tests, also where the workflow's own commit gives it.
        const exportScript = '22-export-own-run-journals.sh';
        await copyFile(path.join(checkedOutController, exportScript), path.join(checkout, String(step.with?.path), checkedOutPath, exportScript));
    }
    const scpPath = path.join(fixture.directory, 'scp');
    await writeFile(
        scpPath,
        [
            '#!/usr/bin/env bash',
            'set -euo pipefail',
            'destination="${@: -1}"',
            '[[ "${destination}" != *:~/* ]] || cp -r -- "${@: -2:1}" "${HOME}/${destination#*:\~/}"'
        ].join('\n')
    );
    await chmod(scpPath, 0o755);
    // The step's one write outside the home directory.
    const linkPath = path.join(fixture.directory, 'ln');
    await writeFile(linkPath, '#!/usr/bin/env bash\n');
    await chmod(linkPath, 0o755);
    // The step names this folder of the host itself.
    const earlierJournals = `/tmp/rallar-distributed-operations/dist-owned-${path.basename(fixture.directory)}`;
    context.onTestFinished(() => rm(earlierJournals, { recursive: true, force: true }));
    await mkdir(earlierJournals, { recursive: true });
    await runOwnedTestProcess(context, {
        executable: 'bash',
        args: ['-c', steps.find(({ name }) => name === 'Copy controller scripts and manifest')?.run ?? 'exit 1'],
        options: {
            cwd: checkout,
            env: {
                PATH: `${fixture.directory}${path.delimiter}${process.env.PATH ?? ''}`,
                HOME: fixture.directory,
                HETZNER_USER: 'owned-user',
                HETZNER_HOST: 'owned-host',
                MANIFEST_PATH: fixture.manifestPath,
                DISTRIBUTED_RUN_ID: path.basename(earlierJournals),
                OWNED_REMOTE_BODY: path.join(fixture.directory, 'remote-body.sh'),
                OWNED_REMOTE_BOUNDARIES: '/dev/null'
            }
        }
    });
    await expect(readdir(earlierJournals)).rejects.toMatchObject({ code: 'ENOENT' });
}

async function writeRemoteRecipeControllerPorts(fixture: RemoteRecipeFixture): Promise<void> {
    const scripts = {
        '10-stop-headless-workers.sh': 'printf "stop\\n" >> "${OWNED_EFFECTS}"',
        '08-rollout-controller.sh':
            'printf "rollout|%s|%s|%s|%s\\n" "${RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT}" "${RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE}" "${RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE}" "${RALLAR_RTC_TOPOLOGY_MESH_PARAM_K}" >> "${OWNED_EFFECTS}"; ' +
            'printf "==> Service status\\nprivate journal line\\nRollout complete: old -> new\\n"; exit "${OWNED_ROLLOUT_EXIT}"',
        '09-start-headless-workers.sh': 'printf "start|%s|%s\\n" "${RALLAR_WRITE_HEADLESS_ENV}" "${RALLAR_INSTALL_PLAYWRIGHT}" >> "${OWNED_EFFECTS}"',
        '16-wait-for-control-agents.sh': 'printf "wait\\n" >> "${OWNED_EFFECTS}"',
        '14-run-distributed-recipe.sh': 'printf "recipe\\n" >> "${OWNED_EFFECTS}"; exit "${OWNED_RECIPE_EXIT}"',
        '22-export-own-run-journals.sh': 'printf "journals|%s\\n" "$*" >> "${OWNED_EFFECTS}"',
        'rallar-control-server.sh':
            'check_control_server_accepts_manifest() { printf "manifest-check|%s\\n" "$1" >> "${OWNED_EFFECTS}"; return "${OWNED_MANIFEST_CHECK_EXIT}"; }',
        'rallar-deployment-readiness.sh': 'validate_rallar_deployment_readiness() { printf "deployment|%s\\n" "$2" >> "${OWNED_EFFECTS}"; }'
    };
    for (const [name, body] of Object.entries(scripts)) {
        await writeFile(path.join(fixture.controllerDirectory, name), `#!/usr/bin/env bash\nset -euo pipefail\n${body}\n`);
    }
    // The rules under test, not boundaries: the remote body reads the ones the workflow copies to the host.
    for (const name of ['rallar-api-rollout-cause.sh', 'rallar-controller-lock.sh', 'rallar-public-rollout.sh']) {
        await copyFile(path.join(repoRoot, 'scripts/hosted-rallar/controller', name), path.join(fixture.controllerDirectory, name));
    }
}

function toRemoteRecipeEnvironment(fixture: RemoteRecipeFixture, scenario: RemoteRecipeScenario): Readonly<Record<string, string>> {
    return {
        RALLAR_BLACK_BOX_AGENT_SOURCE: scenario.agentSource,
        RALLAR_HETZNER_OPERATOR_PHASE: scenario.phase,
        RALLAR_ROLLOUT_BEFORE_RUN: String(scenario.rollout),
        RALLAR_SOURCE_MANIFEST_SHA256: scenario.sourceHash,
        RALLAR_DISTRIBUTED_RUN_ID: 'owned-distributed',
        RALLAR_REPO_REF: 'owned-ref',
        RALLAR_INSTALL_PLAYWRIGHT: 'true',
        RALLAR_WAIT_FOR_HEADLESS_WORKERS: 'true',
        RALLAR_DISTRIBUTED_PREPARE_MARKER: fixture.markerPath,
        RALLAR_DISTRIBUTED_MANIFEST_PATH: fixture.manifestPath,
        RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT: '',
        RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE: '',
        RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE: '',
        RALLAR_RTC_TOPOLOGY_MESH_PARAM_K: '',
        ...scenario.topology,
        ...(scenario.serverTiming === undefined
            ? {}
            : { RALLAR_API_SERVER_TIMING: scenario.serverTiming.requested, RALLAR_API_ENV_FILE: scenario.serverTiming.apiEnvFile })
    };
}

async function runRemoteRecipe(context: TestContext, fixture: RemoteRecipeFixture, scenario: RemoteRecipeScenario): Promise<OwnedTestProcessOutcome> {
    const step = (await readWorkflow(distributedRunnerWorkflowPath)).jobs.run.steps?.find((candidate) => candidate.name === 'Run distributed recipe');
    if (!step?.run) {
        throw new Error('Workflow must own its complete remote execution body.');
    }
    const remoteEnvironment = toRemoteRecipeEnvironment(fixture, scenario);
    const remoteEnvPath = path.join(fixture.directory, 'remote.env');
    await writeFile(remoteEnvPath, Object.entries(remoteEnvironment).map(([name, value]) => `${name}='${value}'`).join('\n'));
    return await runOwnedTestProcess(context, {
        executable: 'bash',
        args: ['-c', step.run],
        options: {
            cwd: repoRoot,
            env: {
                ...process.env,
                HOME: fixture.directory,
                RALLAR_CONTROLLER_LOCK_ROOT: fixture.directory,
                OWNED_ROLLOUT_EXIT: String(scenario.rolloutExit ?? 0),
                PATH: `${fixture.directory}${path.delimiter}${process.env.PATH ?? ''}`,
                RUNNER_TEMP: fixture.directory,
                GITHUB_OUTPUT: path.join(fixture.directory, 'run-output.txt'),
                GITHUB_STEP_SUMMARY: path.join(fixture.directory, 'summary.md'),
                HETZNER_USER: 'owned-user',
                HETZNER_HOST: 'owned-host',
                OWNED_CONTROLLER_DIRECTORY: fixture.controllerDirectory,
                OWNED_EFFECTS: fixture.effectsPath,
                OWNED_REMOTE_ENV: remoteEnvPath,
                OWNED_REMOTE_BODY: path.join(fixture.directory, 'remote-body.sh'),
                OWNED_REMOTE_BOUNDARIES: path.join(fixture.directory, 'remote-boundaries.sh'),
                OWNED_RECIPE_EXIT: String(scenario.recipeExit),
                OWNED_MANIFEST_CHECK_EXIT: String(scenario.manifestCheckExit ?? 0)
            }
        }
    });
}

describe('Hetzner workflow contracts and effects', () => {
    it('keeps 25 public inputs without a CPU capture execution mode', async () => {
        const workflow = await readWorkflow('.github/workflows/github-free-distributed-recipe.yml');
        expect(Object.keys(workflow.on.workflow_dispatch?.inputs ?? {})).toHaveLength(25);
        expect(workflow.on.workflow_dispatch?.inputs?.execution_mode).toMatchObject({
            default: 'hetzner-control',
            options: [
                'hetzner-control',
                'all-local',
                'all-local-postgres',
                'mixed-rtc',
                'mixed-rtc-cli',
                'mixed-fleet',
                'mixed-fleet-cli',
                'mixed-provision',
                'github-provision'
            ]
        });
        for (const job of ['prepare-hetzner', 'operator']) {
            expect(workflow.jobs[job].with).not.toHaveProperty('capture_api_cpu_gc');
        }
    });

    it.for(['manifest', 'override'] as const)('complete defaults body resolves %s values and every topology field', async (mode, context) => {
        const directory = await mkdtemp(path.join(tmpdir(), 'rallar-owned-defaults-'));
        context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
        const manifest = {
            targetPolicy: { expectedParticipantCount: 7 },
            group: { groupId: 'authored-room', applicationId: 'authored-app', workspaceId: 'authored-workspace' },
            metadata: {
                recommendedTerminalTimeoutSeconds: 3900,
                rtcTopologyEnv: {
                    RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT: '2',
                    RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE: '3',
                    RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE: '4',
                    RALLAR_RTC_TOPOLOGY_MESH_PARAM_K: '5'
                }
            }
        };
        await runWorkflowDefaults(context, {
            directory,
            manifest,
            overrides: mode === 'override'
                ? {
                    INPUT_AGENT_COUNT: '9',
                    INPUT_APPLICATION_ID: 'operator-app',
                    INPUT_WORKSPACE_ID: 'operator-workspace',
                    INPUT_TERMINAL_TIMEOUT_SECONDS: '90'
                }
                : undefined
        });
        const outputs = Object.fromEntries(
            (await readFile(path.join(directory, 'defaults-output.txt'), 'utf8')).trim().split('\n').map((line) => line.split('='))
        );
        expect(outputs).toEqual({
            agent_count: mode === 'override' ? '9' : '7',
            source_room_id: 'authored-room',
            application_id: mode === 'override' ? 'operator-app' : 'authored-app',
            workspace_id: mode === 'override' ? 'operator-workspace' : 'authored-workspace',
            terminal_timeout_seconds: mode === 'override' ? '90' : '3900',
            rtc_topology_degree_limit: '2',
            rtc_topology_tree_min_size: '3',
            rtc_topology_mesh_min_size: '4',
            rtc_topology_mesh_param_k: '5'
        });
    });

    it.for(['DEGREE_LIMIT', 'TREE_MIN_SIZE', 'MESH_MIN_SIZE', 'MESH_PARAM_K'])('complete defaults body refuses invalid topology %s', async (key, context) => {
        const directory = await mkdtemp(path.join(tmpdir(), 'rallar-owned-topology-refusal-'));
        context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
        await expect(runWorkflowDefaults(context, {
            directory,
            manifest: {
                targetPolicy: { expectedParticipantCount: 2 },
                group: { groupId: 'room', applicationId: 'app', workspaceId: 'workspace' },
                metadata: { rtcTopologyEnv: { [`RALLAR_RTC_TOPOLOGY_${key}`]: '0' } }
            }
        })).rejects.toMatchObject({ stderr: expect.stringContaining(`metadata.rtcTopologyEnv.RALLAR_RTC_TOPOLOGY_${key} must be a positive integer`) });
    });

    it.for(['full', 'prepare', 'run'])('complete defaults body requires topology preparation for %s', async (phase, context) => {
        const directory = await mkdtemp(path.join(tmpdir(), 'rallar-owned-rollout-fence-'));
        context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
        const result = runWorkflowDefaults(context, {
            directory,
            manifest: {
                targetPolicy: { expectedParticipantCount: 2 },
                group: { groupId: 'room', applicationId: 'app', workspaceId: 'workspace' },
                metadata: { rtcTopologyEnv: { RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE: '2' } }
            },
            overrides: { INPUT_ROLLOUT_BEFORE_RUN: 'false', INPUT_OPERATOR_PHASE: phase }
        });
        if (phase === 'run') {
            await expect(result).resolves.toMatchObject({ stderr: '' });
        }
        else {
            await expect(result).rejects.toMatchObject({ stderr: expect.stringContaining('requires rollout_before_run=true') });
        }
    });

    it('complete remote body applies topology and stops old workers before fresh startup', async (context) => {
        const fixture = await createRemoteRecipeFixture(context);
        await runRemoteRecipe(context, fixture, {
            phase: 'full',
            agentSource: 'hetzner',
            rollout: true,
            sourceHash: 'owned-source-hash',
            recipeExit: 0,
            topology: {
                RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT: '2',
                RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE: '3',
                RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE: '4',
                RALLAR_RTC_TOPOLOGY_MESH_PARAM_K: '5'
            }
        });
        expect((await readFile(fixture.effectsPath, 'utf8')).trim().split('\n')).toEqual([
            'stop',
            'rollout|2|3|4|5',
            'stop',
            'start|1|0',
            'recipe',
            runJournalExportEffect
        ]);
        expect(await readFile(path.join(fixture.directory, 'run-output.txt'), 'utf8')).toContain('exit_code=0\n');
        await expect(readFile(path.join(fixture.directory, 'remote.env'))).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('complete remote body preserves prepare-source identity through changed materialization and refuses a different source', async (context) => {
        const fixture = await createRemoteRecipeFixture(context);
        const scenario: RemoteRecipeScenario = {
            phase: 'prepare',
            agentSource: 'external',
            rollout: true,
            sourceHash: 'owned-source-hash',
            recipeExit: 0,
            topology: { RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE: '2' }
        };
        await runRemoteRecipe(context, fixture, scenario);
        expect(JSON.parse(await readFile(fixture.markerPath, 'utf8'))).toEqual({
            runId: 'owned-distributed',
            ref: 'owned-ref',
            manifestSha: 'owned-source-hash',
            rtcTopologyEnv: {
                RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT: '',
                RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE: '2',
                RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE: '',
                RALLAR_RTC_TOPOLOGY_MESH_PARAM_K: ''
            },
            serverTiming: 'false'
        });
        await writeFile(fixture.manifestPath, '{"materializedIdentity":"run"}\n');
        await runRemoteRecipe(context, fixture, { ...scenario, phase: 'run', rollout: false });
        const successfulEffects = ['stop', 'rollout||2||', `manifest-check|${fixture.manifestPath}`, 'wait', 'recipe', runJournalExportEffect];
        expect((await readFile(fixture.effectsPath, 'utf8')).trim().split('\n')).toEqual(successfulEffects);
        await runRemoteRecipe(context, fixture, { ...scenario, phase: 'run', rollout: false, sourceHash: 'different-source-hash' });
        expect((await readFile(fixture.effectsPath, 'utf8')).trim().split('\n')).toEqual([...successfulEffects, runJournalExportEffect]);
        expect((await readFile(path.join(fixture.directory, 'run-output.txt'), 'utf8')).match(/exit_code=\d+/g)).toEqual([
            'exit_code=0',
            'exit_code=0',
            'exit_code=1'
        ]);
    });

    it('keeps the servers\' own log lines out of the public log of a rollout, and in a private file on the host', async (context) => {
        const fixture = await createRemoteRecipeFixture(context);
        const outcome = await runRemoteRecipe(context, fixture, {
            phase: 'prepare',
            agentSource: 'external',
            rollout: true,
            sourceHash: 'owned-source-hash',
            recipeExit: 0,
            topology: {}
        });
        const publicText = outcome.stdout + outcome.stderr + await readFile(path.join(fixture.directory, 'hetzner-operation.log'), 'utf8');
        expect(publicText).not.toContain('private journal line');
        expect(publicText).toContain('Rollout complete: old -> new');
        const hostLog = path.join(fixture.directory, 'rallar-controller-rollout.log');
        expect(await readFile(hostLog, 'utf8')).toContain('private journal line');
        expect((await stat(hostLog)).mode & 0o777).toBe(0o600);
    });

    it('ends the preparation when the rollout fails, and names the file with its full output', async (context) => {
        const fixture = await createRemoteRecipeFixture(context);
        const outcome = await runRemoteRecipe(context, fixture, {
            phase: 'prepare',
            agentSource: 'external',
            rollout: true,
            rolloutExit: 5,
            sourceHash: 'owned-source-hash',
            recipeExit: 0,
            topology: {}
        });
        expect(await readFile(path.join(fixture.directory, 'run-output.txt'), 'utf8')).toContain('exit_code=5\n');
        await expect(readFile(fixture.markerPath)).rejects.toMatchObject({ code: 'ENOENT' });
        expect(outcome.stdout + outcome.stderr).toContain('~/rallar-controller-rollout.log');
    });

    // A diagnostic run leaves the API instrumented; a later prepare without a rollout must not inherit that.
    it.for([
        { applied: 'RALLAR_TIMING_LOGS=1', requested: 'false', effects: ['stop', 'rollout||||'] },
        { applied: '', requested: 'false', effects: ['stop', 'rollout||||'] },
        { applied: 'RALLAR_TIMING_LOGS=0', requested: 'false', effects: [] },
        { applied: 'RALLAR_TIMING_LOGS=0', requested: 'true', effects: ['stop', 'rollout||||'] },
        { applied: 'RALLAR_TIMING_LOGS=1', requested: 'true', effects: [] }
    ])('complete remote prepare body rolls out when the API env $applied differs from server timing $requested', async (input, context) => {
        const fixture = await createRemoteRecipeFixture(context);
        const apiEnvFile = path.join(fixture.directory, 'api-v1.env');
        await writeFile(apiEnvFile, `PORT=8080\n${input.applied}\n`);

        await runRemoteRecipe(context, fixture, {
            phase: 'prepare',
            agentSource: 'external',
            rollout: false,
            sourceHash: 'owned-source-hash',
            recipeExit: 0,
            topology: {},
            serverTiming: { requested: input.requested, apiEnvFile }
        });

        const effects = await readFile(fixture.effectsPath, 'utf8').catch(() => '');
        expect(effects.trim().split('\n').filter((line) => line !== '')).toEqual([...input.effects, `manifest-check|${fixture.manifestPath}`]);
        expect(JSON.parse(await readFile(fixture.markerPath, 'utf8'))).toMatchObject({ serverTiming: input.requested });
    });

    it('fails a prepare phase whose manifest the control server refuses, after the rollout and without a marker', async (context) => {
        const fixture = await createRemoteRecipeFixture(context);

        await runRemoteRecipe(context, fixture, {
            phase: 'prepare',
            agentSource: 'external',
            rollout: true,
            sourceHash: 'owned-source-hash',
            recipeExit: 0,
            topology: {},
            manifestCheckExit: 1
        });

        expect((await readFile(fixture.effectsPath, 'utf8')).trim().split('\n')).toEqual([
            'stop',
            'rollout||||',
            `manifest-check|${fixture.manifestPath}`
        ]);
        expect(await readFile(path.join(fixture.directory, 'run-output.txt'), 'utf8')).toContain('exit_code=1\n');
        const log = await readFile(path.join(fixture.directory, 'hetzner-operation.log'), 'utf8');
        expect(log.match(/^RALLAR_OPERATION_STAGE=.*$/gm)?.at(-1)).toBe('RALLAR_OPERATION_STAGE=manifest-acceptance');
        await expect(readFile(fixture.markerPath)).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it.for(['prepare', 'full'] as const)('tests nothing in phase %s while API rollouts are on hold, and says why', async (phase, context) => {
        const fixture = await createRemoteRecipeFixture(context);
        await writeFile(
            path.join(fixture.controllerDirectory, '08-rollout-controller.sh'),
            '#!/usr/bin/env bash\necho RALLAR_API_ROLLOUTS_HELD=earlier\necho "RALLAR_RUN_SUMMARY=API rollouts are on hold."\nexit 1\n'
        );

        await runRemoteRecipe(context, fixture, {
            phase,
            agentSource: 'hetzner',
            rollout: true,
            sourceHash: 'owned-source-hash',
            recipeExit: 0,
            topology: {}
        });

        expect(await readFile(fixture.effectsPath, 'utf8')).toBe('stop\n');
        expect(await readFile(path.join(fixture.directory, 'run-output.txt'), 'utf8')).toContain('held=true\n');
        expect(await readFile(path.join(fixture.directory, 'summary.md'), 'utf8')).toBe('API rollouts are on hold.\n');
        expect(await readFile(path.join(fixture.directory, 'hetzner-operation.log'), 'utf8')).not.toContain('The rollout failed');
        const steps = (await readWorkflow(distributedRunnerWorkflowPath)).jobs.run.steps ?? [];
        expect(steps.find((step) => step.name === 'Fail a run by hand that met the hold of the API rollouts')?.if).toBe(
            'always() && steps.run_recipe.outputs.held == \'true\' && github.event_name != \'push\''
        );
    });

    it('asks the control server about the manifest of a revision older than that check', async (context) => {
        const fixture = await createRemoteRecipeFixture(context);
        await deliverOlderControllerScripts(context, fixture);

        await runRemoteRecipe(context, fixture, {
            phase: 'prepare',
            agentSource: 'external',
            rollout: false,
            sourceHash: 'owned-source-hash',
            recipeExit: 0,
            // Nothing listens on the discard port, so the delivered check itself reports the failure.
            topology: { RALLAR_CONTROL_HTTP_URL: 'http://127.0.0.1:9' }
        });

        const log = await readFile(path.join(fixture.directory, 'hetzner-operation.log'), 'utf8');
        expect(log).toContain('POST /distributed-runs/resolve-targets failed before receiving an HTTP response');
        expect(log).not.toContain('No such file or directory');
        expect(await readFile(path.join(fixture.directory, 'run-output.txt'), 'utf8')).toContain('exit_code=1\n');
    });

    // A rollback: the workflow of `main` runs an older ref, whose controller scripts have no such rule.
    it.for([
        { rollout: true, applied: 'RALLAR_TIMING_LOGS=0', effects: ['stop', 'rollout||||', 'wait', 'recipe'] },
        { rollout: false, applied: 'RALLAR_TIMING_LOGS=1', effects: ['stop', 'rollout||||', 'wait', 'recipe'] },
        { rollout: false, applied: 'RALLAR_TIMING_LOGS=0', effects: ['wait', 'recipe'] }
    ])('runs a revision older than the restart rule with rollout $rollout on an API with $applied', async ({ rollout, applied, effects }, context) => {
        const fixture = await createRemoteRecipeFixture(context);
        await deliverOlderControllerScripts(context, fixture);
        const apiEnvFile = path.join(fixture.directory, 'api-v1.env');
        await writeFile(apiEnvFile, `${applied}\n`);

        await runRemoteRecipe(context, fixture, {
            phase: 'full',
            agentSource: 'external',
            rollout,
            sourceHash: 'owned-source-hash',
            recipeExit: 0,
            topology: {},
            serverTiming: { requested: 'false', apiEnvFile }
        });

        expect(await readFile(path.join(fixture.directory, 'hetzner-operation.log'), 'utf8')).not.toContain('No such file or directory');
        expect(await readFile(path.join(fixture.directory, 'run-output.txt'), 'utf8')).toContain('exit_code=0\n');
        expect((await readFile(fixture.effectsPath, 'utf8')).trim().split('\n')).toEqual([...effects, runJournalExportEffect]);
    });

    it('complete remote run body refuses a server timing other than the one its prepare phase applied', async (context) => {
        const fixture = await createRemoteRecipeFixture(context);
        const apiEnvFile = path.join(fixture.directory, 'api-v1.env');
        await writeFile(apiEnvFile, 'RALLAR_TIMING_LOGS=1\n');
        const scenario: RemoteRecipeScenario = {
            phase: 'prepare',
            agentSource: 'external',
            rollout: true,
            sourceHash: 'owned-source-hash',
            recipeExit: 0,
            topology: {},
            serverTiming: { requested: 'true', apiEnvFile }
        };
        await runRemoteRecipe(context, fixture, scenario);

        await runRemoteRecipe(context, fixture, { ...scenario, phase: 'run', rollout: false, serverTiming: { requested: 'false', apiEnvFile } });

        expect(await readFile(path.join(fixture.directory, 'hetzner-operation.log'), 'utf8')).toContain(
            'The prepare phase applied server_timing=true, but this run requests server_timing=false'
        );
        expect((await readFile(path.join(fixture.directory, 'run-output.txt'), 'utf8')).match(/exit_code=\d+/g)).toEqual([
            'exit_code=0',
            'exit_code=1'
        ]);
        expect((await readFile(fixture.effectsPath, 'utf8')).trim().split('\n')).not.toContain('recipe');
    });

    it('complete remote body records a failed recipe exit and preserves its operation evidence', async (context) => {
        const fixture = await createRemoteRecipeFixture(context);
        await runRemoteRecipe(context, fixture, {
            phase: 'run',
            agentSource: 'external',
            rollout: false,
            sourceHash: 'owned-source-hash',
            recipeExit: 17,
            topology: {}
        });
        expect((await readFile(fixture.effectsPath, 'utf8')).trim().split('\n')).toEqual(['wait', 'recipe', runJournalExportEffect]);
        expect(await readFile(path.join(fixture.directory, 'run-output.txt'), 'utf8')).toContain('exit_code=17\n');
        await expect(readFile(path.join(fixture.directory, 'remote.env'))).rejects.toMatchObject({ code: 'ENOENT' });
        expect(await readFile(path.join(fixture.directory, 'hetzner-operation.log'), 'utf8')).toContain('RALLAR_OPERATION_STAGE=agent-readiness');
        const steps = (await readWorkflow(distributedRunnerWorkflowPath)).jobs.run.steps ?? [];
        const stepIndex = (name: string) => steps.findIndex((step) => step.name === name);
        expect(steps[stepIndex('Copy run journals')]?.if).toBe(
            'always() && inputs.operator_phase != \'prepare\' && steps.controller_scripts.outcome == \'success\''
        );
        expect(stepIndex('Copy run journals')).toBeGreaterThan(stepIndex('Run distributed recipe'));
        expect(stepIndex('Copy run journals')).toBeLessThan(stepIndex('Generate Hetzner operation diagnostics'));
        expect(stepIndex('Generate Hetzner operation diagnostics')).toBeLessThan(stepIndex('Upload Hetzner operation diagnostics'));
        const unlessHeld = 'always() && steps.run_recipe.outputs.held != \'true\'';
        expect(steps.find((step) => step.name === 'Generate Hetzner operation diagnostics')?.if).toBe(unlessHeld);
        expect(steps?.find((step) => step.name === 'Upload Hetzner operation diagnostics')).toMatchObject({
            if: unlessHeld,
            uses: expect.stringContaining('actions/upload-artifact@')
        });
        await expect(readFile(path.join(fixture.directory, 'remote.env'))).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it.for([0, 1])('complete journal copy body lands the run-window journals in the operation artifact and survives scp exit %i', async (scpExit, context) => {
        const directory = await mkdtemp(path.join(tmpdir(), 'rallar-owned-journal-copy-'));
        context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
        const scpPath = path.join(directory, 'scp');
        await writeFile(
            scpPath,
            [
                '#!/usr/bin/env bash',
                'set -euo pipefail',
                'printf "%s\\n" "$*" >> "${OWNED_SCP_ARGS}"',
                'source="${@: -2:1}"',
                'destination="${@: -1}"',
                'if [[ "${OWNED_SCP_EXIT}" != "0" ]]; then echo "scp: owned failure" >&2; exit "${OWNED_SCP_EXIT}"; fi',
                'mkdir -p "${destination}/${source##*/}"',
                'printf "api\\n" > "${destination}/${source##*/}/api-journal.log"',
                'printf "control\\n" > "${destination}/${source##*/}/control-journal.log"'
            ].join('\n')
        );
        await chmod(scpPath, 0o755);
        const step = (await readWorkflow(distributedRunnerWorkflowPath)).jobs.run.steps?.find((candidate) => candidate.name === 'Copy run journals');
        if (!step?.run) {
            throw new Error('Workflow must own its complete run journal copy body.');
        }
        await runOwnedTestProcess(context, {
            executable: 'bash',
            args: ['-c', step.run],
            options: {
                cwd: directory,
                env: {
                    PATH: `${directory}${path.delimiter}${process.env.PATH ?? ''}`,
                    RUNNER_TEMP: directory,
                    HETZNER_USER: 'owned-user',
                    HETZNER_HOST: 'owned-host',
                    DISTRIBUTED_RUN_ID: 'owned-distributed',
                    OWNED_SCP_ARGS: path.join(directory, 'scp-args.txt'),
                    OWNED_SCP_EXIT: String(scpExit)
                }
            }
        });
        expect((await readFile(path.join(directory, 'scp-args.txt'), 'utf8')).trim()).toMatch(
            /^-i \S+\/\.ssh\/hetzner -r owned-user@owned-host:\/tmp\/rallar-distributed-operations\/owned-distributed \.artifacts\/hetzner-operation\/$/
        );
        const operationLog = await readFile(path.join(directory, 'hetzner-operation.log'), 'utf8').catch(() => '');
        if (scpExit === 0) {
            expect(await readFile(path.join(directory, '.artifacts/hetzner-operation/owned-distributed/api-journal.log'), 'utf8')).toBe('api\n');
            expect(await readFile(path.join(directory, '.artifacts/hetzner-operation/owned-distributed/control-journal.log'), 'utf8')).toBe('control\n');
            expect(operationLog).not.toContain('Run journal copy exited');
        }
        else {
            expect(operationLog).toContain('scp: owned failure');
            expect(operationLog).toContain('Run journal copy exited with code 1.');
        }
    });

    it.for(['bogus', 'OFF', ' native '])('RUN forwarding complete workflow refuses %s before output effects', async (mode, context) => {
        const directory = await mkdtemp(path.join(tmpdir(), 'rallar-invalid-run-workflow-'));
        context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
        const sourceText = await readFile(path.join(repoRoot, supportedMainlineManifestPaths[2]), 'utf8');
        const authored = decodeDistributedRunManifest(JSON.parse(sourceText))
            .fold((issues) => {
                throw new Error(toDistributedRunManifestValidationText(issues));
            }, (manifest) => manifest);
        const sourcePath = path.join(directory, 'source.json');
        await writeFile(sourcePath, sourceText);
        await expect(runWorkflowMaterialization(context, { directory, sourcePath, group: authored.group, rtcCaptureMode: mode }))
            .rejects.toMatchObject({ stdout: expect.stringContaining('RTC capture mode must be off, signaling or native.') });
        for (const file of ['rallar-distributed-manifest.json', 'rallar-manifest-materialization.json', 'outputs.txt']) {
            await expect.soft(readFile(path.join(directory, file))).rejects.toMatchObject({ code: 'ENOENT' });
        }
        expect(await readFile(sourcePath, 'utf8')).toBe(sourceText);
    });

    it.for([
        { label: 'omitted', mode: undefined, expected: undefined },
        { label: 'blank', mode: '', expected: undefined },
        { label: 'whitespace', mode: ' \t ', expected: undefined },
        { label: 'off', mode: 'off', expected: 'off' },
        { label: 'signaling', mode: 'signaling', expected: 'signaling' },
        { label: 'native', mode: 'native', expected: 'native' }
    ])('RUN forwarding dispatch $label reaches real gh argv', async (input, context) => {
        const fixture = await createGhDispatchFixture({ label: 'rallar-run-dispatch-', secretResponses: completeSecretResponses });
        const args = [dispatchScriptPath, 'apps/rallar-black-box/manifests/hetzner/03-rtc-smoke-2-agent.json', '--run-id', 'run-capture'];
        if (input.mode !== undefined) {
            args.push('--rtc-capture-mode', input.mode);
        }
        await runOwnedTestProcess(context, { executable: 'bash', args, options: { cwd: repoRoot, env: fixture.environment } });
        const emitted = (await readFile(fixture.argsFile, 'utf8')).trim().split('\n');
        expect(emitted.filter((value) => value.startsWith('rtc_capture_mode='))).toEqual(
            input.expected === undefined ? [] : [`rtc_capture_mode=${input.expected}`]
        );
        expect(emitted).toContain('run_id=run-capture');
    });

    it.for(['bogus', 'OFF', ' native '])('RUN forwarding dispatch refuses %s before any gh effect', async (mode, context) => {
        const fixture = await createGhDispatchFixture({ label: 'rallar-run-refusal-gh-' });
        await expect(runOwnedTestProcess(context, {
            executable: 'bash',
            args: [dispatchScriptPath, 'apps/rallar-black-box/manifests/hetzner/03-rtc-smoke-2-agent.json', '--rtc-capture-mode', mode],
            options: { cwd: repoRoot, env: fixture.environment }
        })).rejects.toBeInstanceOf(Error);
        await expect(readFile(fixture.argsFile)).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('RUN forwarding dispatch refuses option-shaped mode before any gh effect', async (context) => {
        const fixture = await createGhDispatchFixture({ label: 'rallar-run-option-refusal-gh-' });
        await expect.soft(runOwnedTestProcess(context, {
            executable: 'bash',
            args: [dispatchScriptPath, 'apps/rallar-black-box/manifests/hetzner/03-rtc-smoke-2-agent.json', '--rtc-capture-mode', '--version'],
            options: { cwd: repoRoot, env: fixture.environment }
        })).rejects.toMatchObject({
            stderr: expect.stringContaining('RTC capture mode must be off, signaling or native.')
        });
        await expect.soft(readFile(fixture.argsFile)).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it.for([
        { workflowPath: distributedWorkflowPath, jobs: ['run'] },
        { workflowPath: '.github/workflows/github-free-distributed-recipe.yml', jobs: ['prepare-hetzner', 'operator'] }
    ])('declares optional authored RTC capture and forwards it to each recipe caller in $workflowPath', async ({ workflowPath, jobs }) => {
        const workflow = await readWorkflow(workflowPath);
        expect(workflow.on.workflow_dispatch?.inputs?.rtc_capture_mode).toMatchObject({ required: false, default: '' });
        for (const job of jobs) {
            expect(workflow.jobs[job]).toMatchObject({
                uses: './.github/workflows/hetzner-distributed-recipe-runner.yml',
                with: { rtc_capture_mode: '${{ inputs.rtc_capture_mode }}' }
            });
        }
    });

    it('makes the Node loader and dependencies available before manifest materialization', async (context) => {
        const runner = await readWorkflow(distributedRunnerWorkflowPath);
        expect(runner.on.workflow_call?.inputs?.rtc_capture_mode).toMatchObject({ required: false, default: '' });
        const steps = runner.jobs.run.steps;
        if (!steps) {
            throw new Error('Runner requires complete execution steps.');
        }
        const materializationIndex = steps.findIndex((step) => step.name === 'Materialize run manifest');
        expect(materializationIndex).toBeGreaterThanOrEqual(0);
        const prerequisites = steps.slice(0, materializationIndex);
        const setupIndex = prerequisites.findIndex((step) => step.uses?.startsWith('actions/setup-node@') && step.if === undefined);
        expect(setupIndex).toBeGreaterThanOrEqual(0);
        const directory = await mkdtemp(path.join(tmpdir(), 'rallar-loader-install-'));
        context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
        const executablePath = path.join(directory, 'npm');
        await writeFile(executablePath, '#!/usr/bin/env bash\nprintf "%s\\n" "${1:-}" >> "${OWNED_NPM_SUBCOMMANDS}"\n');
        await chmod(executablePath, 0o755);
        const subcommandsPath = path.join(directory, 'npm-subcommands.txt');
        let installIndex = -1;
        for (const [index, step] of prerequisites.entries()) {
            if (!step.run) {
                continue;
            }
            await writeFile(subcommandsPath, '');
            await runOwnedTestProcess(context, {
                executable: 'bash',
                args: ['-c', step.run],
                options: {
                    cwd: repoRoot,
                    env: {
                        PATH: `${directory}${path.delimiter}${process.env.PATH ?? ''}`,
                        OWNED_NPM_SUBCOMMANDS: subcommandsPath,
                        GITHUB_OUTPUT: path.join(directory, 'outputs.txt'),
                        INPUT_RUN_ID: 'owned-run',
                        MANIFEST_PATH: path.join(repoRoot, supportedMainlineManifestPaths[0]),
                        INPUT_AGENT_COUNT: '',
                        INPUT_ROOM_ID: '',
                        INPUT_APPLICATION_ID: '',
                        INPUT_WORKSPACE_ID: '',
                        INPUT_TERMINAL_TIMEOUT_SECONDS: '',
                        INPUT_ROLLOUT_BEFORE_RUN: 'true',
                        INPUT_AGENT_SOURCE: 'hetzner',
                        INPUT_OPERATOR_PHASE: 'full'
                    }
                }
            });
            const subcommands = (await readFile(subcommandsPath, 'utf8')).split('\n');
            if (subcommands.includes('ci')) {
                expect(step.if).toBeUndefined();
                installIndex = index;
                break;
            }
        }
        expect(installIndex).toBeGreaterThan(setupIndex);
        expect(steps[materializationIndex].env?.INPUT_RTC_CAPTURE_MODE).toBe('${{ inputs.rtc_capture_mode }}');
    });

    it.for(
        [
            { label: 'omitted', mode: undefined, expected: 'native', authored: 'native' },
            { label: 'blank', mode: '', expected: 'native', authored: 'native' },
            { label: 'whitespace', mode: ' \t ', expected: 'native', authored: 'native' },
            { label: 'off', mode: 'off', expected: 'off', authored: 'native' },
            { label: 'signaling', mode: 'signaling', expected: 'signaling', authored: 'off' },
            { label: 'native', mode: 'native', expected: 'native', authored: 'off' }
        ] as const
    )('RUN forwarding complete workflow materialization body $label', async (input, context) => {
        const directory = await mkdtemp(path.join(tmpdir(), 'rallar-run-workflow-'));
        context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
        const authored = decodeDistributedRunManifest(JSON.parse(await readFile(path.join(repoRoot, supportedMainlineManifestPaths[2]), 'utf8')))
            .fold((issues) => {
                throw new Error(toDistributedRunManifestValidationText(issues));
            }, (manifest) => manifest);
        const source = { ...authored, rtcCaptureMode: input.authored };
        const sourceText = `${JSON.stringify(source)}\n`;
        const sourcePath = path.join(directory, 'source.json');
        await writeFile(sourcePath, sourceText);
        await runWorkflowMaterialization(context, { directory, sourcePath, group: source.group, rtcCaptureMode: input.mode });
        const output = decodeDistributedRunManifest(JSON.parse(await readFile(path.join(directory, 'rallar-distributed-manifest.json'), 'utf8')))
            .fold((issues) => {
                throw new Error(toDistributedRunManifestValidationText(issues));
            }, (manifest) => manifest);
        expect.soft(output.rtcCaptureMode).toBe(input.expected);
        expect(output.recipes).toEqual(source.recipes);
        expect(output.group).toEqual(source.group);
        expect(await readFile(sourcePath, 'utf8')).toBe(sourceText);
    });

    it.for([
        { fault: undefined, output: 'has_api_replica_fault=false' },
        { fault: { unit: 'rallar-api-v1-2.service', holdSeconds: 30, secondsAfterWindowOpens: 60 }, output: 'has_api_replica_fault=true' }
    ])('materialization keeps the api replica fault $fault and answers $output', async ({ fault, output }, context) => {
        const directory = await mkdtemp(path.join(tmpdir(), 'rallar-replica-fault-materialization-'));
        context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
        const authored = JSON.parse(await readFile(path.join(repoRoot, healthManifestPath), 'utf8'));
        const sourcePath = path.join(directory, 'source.json');
        await writeFile(sourcePath, JSON.stringify({ ...authored, metadata: { ...authored.metadata, apiReplicaFault: fault } }));

        await runWorkflowMaterialization(context, { directory, sourcePath, group: authored.group });

        const materialized = JSON.parse(await readFile(path.join(directory, 'rallar-distributed-manifest.json'), 'utf8'));
        expect(materialized.metadata.apiReplicaFault).toEqual(fault);
        expect((await readFile(path.join(directory, 'outputs.txt'), 'utf8')).split('\n')).toContain(output);
    });

    it('forwards manual manifest identity and inherited secrets to the reusable runner', async () => {
        const workflow = await readWorkflow(distributedWorkflowPath);
        expect(workflow.on.workflow_dispatch).toBeDefined();
        expect(workflow.jobs.run).toMatchObject({
            uses: './.github/workflows/hetzner-distributed-recipe-runner.yml',
            secrets: 'inherit',
            with: {
                manifest_path: '${{ inputs.manifest_path }}',
                ref: '${{ inputs.ref }}',
                run_id: '${{ inputs.run_id }}'
            }
        });
        expect(workflow.on.workflow_dispatch?.inputs?.room_id).toMatchObject({ required: false, default: '' });
    });

    it('uses one materialized manifest as the worker and distributed-run scope authority', async () => {
        const workflow = await readWorkflow(distributedRunnerWorkflowPath);
        const steps = workflow.jobs.run?.steps;
        if (!steps) {
            throw new Error('Runner workflow requires its execution steps.');
        }
        const materialization = steps.find((step) => step.name === 'Materialize run manifest');
        const copy = steps.find((step) => step.name === 'Copy controller scripts and manifest');
        const render = steps.find((step) => step.name === 'Render remote run env');

        expect(materialization).toMatchObject({
            id: 'manifest_materialization',
            name: 'Materialize run manifest'
        });
        expect(copy?.env?.MANIFEST_PATH).toBe(
            '${{ steps.manifest_materialization.outputs.manifest_path }}'
        );
        expect(render?.env?.RALLAR_BLACK_BOX_ROOM_ID).toBe(
            '${{ steps.manifest_materialization.outputs.group_id }}'
        );
    });

    it('locks complete Hetzner production runs in their callers', async () => {
        const runner = await readWorkflow(distributedRunnerWorkflowPath);
        const manualCaller = await readWorkflow(distributedWorkflowPath);
        const supportedCaller = await readWorkflow(supportedManifestsWorkflowPath);

        expect(runner).not.toHaveProperty('concurrency');
        expect(manualCaller.concurrency).toEqual(productionConcurrency);
        expect(supportedCaller.concurrency).toEqual(productionConcurrency);
    });

    it('fails every unsuccessful distributed recipe phase after evidence handling', async (context) => {
        const workflow = await readWorkflow(distributedRunnerWorkflowPath);
        const runnerJob = workflow.jobs.run;
        const failureStep = runnerJob?.steps?.find(
            (step) => step.name === 'Fail if distributed recipe operation failed'
        );

        expect(failureStep).toMatchObject({
            name: 'Fail if distributed recipe operation failed',
            if: 'always() && steps.run_recipe.outputs.held != \'true\' && steps.operation_diagnostics.outputs.operation_status != \'succeeded\''
        });
        if (!failureStep?.run) {
            throw new Error('Runner requires its complete operation failure body.');
        }
        const directory = await mkdtemp(path.join(tmpdir(), 'rallar-operation-failure-'));
        context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
        await writeFile(
            path.join(directory, 'operation-report.json'),
            JSON.stringify({
                evidenceExcerpt: 'readiness failed',
                nextAction: 'inspect controller readiness'
            })
        );
        await writeFile(path.join(directory, 'summary.md'), 'retained operation summary');
        await expect(runOwnedTestProcess(context, {
            executable: 'bash',
            args: ['-c', failureStep.run],
            options: {
                cwd: repoRoot,
                env: {
                    PATH: process.env.PATH,
                    DIAGNOSTICS_DIR: directory,
                    FAILURE_CATEGORY: 'readiness',
                    FAILURE_STAGE: 'agent-readiness',
                    FAILURE_COMPONENT: 'controller'
                }
            }
        })).rejects.toMatchObject({
            code: 1,
            stdout: expect.stringContaining('controller failed during agent-readiness. Evidence: readiness failed Next action: inspect controller readiness'),
            stderr: expect.stringContaining('retained operation summary')
        });
        expect(runnerJob?.steps?.at(-1)).toEqual(failureStep);
    });

    it('declares blank manifest-derived count and timeout inputs at the manual boundary', async () => {
        const manual = await readWorkflow(distributedWorkflowPath);
        expect(manual.on.workflow_dispatch?.inputs?.agent_count).toMatchObject({ required: false, default: '' });
        expect(manual.on.workflow_dispatch?.inputs?.terminal_timeout_seconds).toMatchObject({ required: false, default: '' });
        expect(manual.jobs.run.with?.agent_count).toBe('${{ inputs.agent_count }}');
    });

    it('registers per-agent users by default at every boundary that starts agents', async () => {
        const browsers = await readWorkflow('.github/workflows/hetzner-headless-browsers.yml');
        expect(browsers.on.workflow_dispatch?.inputs?.register_before_login).toMatchObject({ default: true });
        const manual = await readWorkflow(distributedWorkflowPath);
        const runner = await readWorkflow(distributedRunnerWorkflowPath);
        expect(manual.on.workflow_dispatch?.inputs?.register_before_login).toMatchObject({ default: true });
        expect(runner.on.workflow_call?.inputs?.register_before_login).toMatchObject({ default: true });
        expect(manual.jobs.run.with?.register_before_login).toBe('${{ inputs.register_before_login }}');
    });

    it('leaves the API uninstrumented unless a caller selects server timing for the rollout', async () => {
        const runner = await readWorkflow(distributedRunnerWorkflowPath);
        const render = runner.jobs.run.steps?.find((step) => step.name === 'Render remote run env');
        expect(runner.on.workflow_call?.inputs?.server_timing).toMatchObject({ type: 'boolean', default: false });
        expect(render?.env?.RALLAR_API_SERVER_TIMING).toBe('${{ inputs.server_timing }}');
        expect(render?.run).toContain('printf \'RALLAR_API_SERVER_TIMING=%s\\n\' "$(quote "${RALLAR_API_SERVER_TIMING}")"');
    });

    it('offers server timing at the manual boundary, off by default, and hands it to the runner', async () => {
        const manual = await readWorkflow(distributedWorkflowPath);
        expect(manual.on.workflow_dispatch?.inputs?.server_timing).toMatchObject({ type: 'boolean', default: false });
        expect(manual.jobs.run.with?.server_timing).toBe('${{ inputs.server_timing }}');
    });

    it('binds external-agent and split prepare/run operator modes at their public workflow fields', async () => {
        const manual = await readWorkflow(distributedWorkflowPath);
        const runner = await readWorkflow(distributedRunnerWorkflowPath);
        expect(manual.jobs.run.with).toMatchObject({
            agent_source: '${{ inputs.agent_source }}',
            operator_phase: '${{ inputs.operator_phase }}',
            control_url: '${{ inputs.control_url }}',
            control_http_url: '${{ inputs.control_http_url }}'
        });
        expect(runner.jobs.run.steps?.find((step) => step.name === 'Render remote run env')?.env).toMatchObject({
            RALLAR_REPO_REF: '${{ inputs.ref }}',
            RALLAR_BLACK_BOX_AGENT_SOURCE: '${{ inputs.agent_source }}',
            RALLAR_HETZNER_OPERATOR_PHASE: '${{ inputs.operator_phase }}',
            RALLAR_BLACK_BOX_CONTROL_URL: '${{ inputs.control_url }}',
            RALLAR_CONTROL_HTTP_URL: '${{ inputs.control_http_url }}',
            RALLAR_BLACK_BOX_CONTROL_READ_TOKEN: '${{ secrets.RALLAR_BLACK_BOX_CONTROL_READ_TOKEN || secrets.RALLAR_BLACK_BOX_CONTROL_TOKEN }}',
            RALLAR_SOURCE_MANIFEST_SHA256: '${{ steps.manifest_materialization.outputs.source_manifest_sha256 }}'
        });
        expect(runner.jobs.run.steps?.find((step) => step.name === 'Copy distributed artifacts')?.if).toContain('inputs.operator_phase != \'prepare\'');
    });

    it('keeps risk-selected main pushes and manual dispatch on the serial matrix', async () => {
        const parsedWorkflow = await readWorkflow(supportedManifestsWorkflowPath);
        const matrix = parsedWorkflow.jobs.run?.strategy?.matrix;
        if (!matrix || !('include' in matrix)) {
            throw new Error('Supported-suite workflow requires its authored matrix.');
        }
        const matrixPaths = matrix.include.map((entry) => entry.manifest_path);

        expect(parsedWorkflow.on.push?.branches).toContain('main');
        expect(parsedWorkflow.on.workflow_dispatch).toBeDefined();
        expect(parsedWorkflow.on.push?.paths).toBeUndefined();
        expect(parsedWorkflow.jobs.run?.strategy).toMatchObject({ 'fail-fast': false, 'max-parallel': 1 });
        expect(matrixPaths).toEqual(supportedMainlineManifestPaths);
        expect(parsedWorkflow.jobs.run).toMatchObject({
            uses: './.github/workflows/hetzner-distributed-recipe-runner.yml',
            secrets: 'inherit',
            with: {
                ref: '${{ github.sha }}',
                run_id: 'main-${{ github.run_id }}-${{ github.run_attempt }}-${{ matrix.manifest_id }}'
            }
        });
    });

    it('prepares the supported commit once before running the serial manifest matrix', async () => {
        const parsedWorkflow = await readWorkflow(supportedManifestsWorkflowPath);
        const prepareJob = parsedWorkflow.jobs.prepare;
        const runJob = parsedWorkflow.jobs.run;

        expect(prepareJob).toMatchObject({
            needs: ['selection', 'preflight'],
            uses: './.github/workflows/hetzner-distributed-recipe-runner.yml',
            with: {
                ref: '${{ github.sha }}',
                operator_phase: 'prepare',
                rollout_before_run: true,
                install_playwright: true,
                wait_for_agents: false,
                stop_after_run: false
            }
        });
        expect(runJob).toMatchObject({
            needs: ['selection', 'prepare'],
            uses: './.github/workflows/hetzner-distributed-recipe-runner.yml',
            with: {
                ref: '${{ github.sha }}',
                operator_phase: 'run',
                rollout_before_run: false,
                install_playwright: false
            }
        });

        for (const manifestPath of supportedMainlineManifestPaths) {
            const decoded = decodeDistributedRunManifest(JSON.parse(await readFile(path.join(repoRoot, manifestPath), 'utf8')));
            const manifest = decoded.fold((issues) => {
                throw new Error(toDistributedRunManifestValidationText(issues));
            }, (value) => value);
            expect(manifest.metadata?.rtcTopologyEnv).toBeUndefined();
        }
    });

    // A hard-coded '300' overrode each manifest's own recommendation, which the runner reads when the input is blank.
    it('lets every supported manifest\'s own recommended terminal timeout bound its run', async () => {
        const parsedWorkflow = await readWorkflow(supportedManifestsWorkflowPath);
        for (const job of ['prepare', 'run']) {
            expect(parsedWorkflow.jobs[job]?.with, job).not.toHaveProperty('terminal_timeout_seconds');
        }
        const runner = await readWorkflow(distributedRunnerWorkflowPath);
        expect(runner.on.workflow_call?.inputs?.terminal_timeout_seconds?.default).toBe('');
        const catalog = createHetznerDistributedManifestCatalog();
        for (const manifestPath of supportedMainlineManifestPaths) {
            const entry = catalog.find((candidate) => candidate.filePath === manifestPath);
            expect(entry?.manifest.metadata.recommendedTerminalTimeoutSeconds, manifestPath).toEqual(expect.any(Number));
        }
    });

    it('rejects topology-specific manifests from the shared supported-suite preparation', async (context) => {
        const directory = await mkdtemp(path.join(tmpdir(), 'rallar-supported-topology-'));
        onTestFinished(() => rm(directory, { recursive: true, force: true }));
        const topologyManifestPath = path.join(directory, 'topology.json');
        await writeFile(
            topologyManifestPath,
            JSON.stringify({
                metadata: {
                    rtcTopologyEnv: {
                        RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE: '2'
                    }
                }
            })
        );
        const scriptPath = path.join(
            repoRoot,
            'scripts/hosted-rallar/actions/validate-hetzner-shared-preparation.mjs'
        );

        await expect(
            runOwnedTestProcess(context, {
                executable: 'node',
                args: [
                    scriptPath,
                    path.join(repoRoot, supportedMainlineManifestPaths[0]),
                    topologyManifestPath
                ],
                options: {}
            })
        ).rejects.toMatchObject({
            stderr: expect.stringContaining('requires its own preparation cohort')
        });

        const parsedWorkflow = await readWorkflow(supportedManifestsWorkflowPath);
        const preflightJob = parsedWorkflow.jobs.preflight;
        expect(
            preflightJob?.steps?.some((step) => step.run?.includes('validate-hetzner-shared-preparation.mjs'))
        ).toBe(true);
    });

    it('keeps the artifacts of a run for a week', async () => {
        const uploads = Object.values((await readWorkflow(distributedRunnerWorkflowPath)).jobs)
            .flatMap((job) => job.steps ?? [])
            .filter((step) => step.uses?.startsWith('actions/upload-artifact@'));

        expect(uploads.map((step) => step.with?.['retention-days'])).toEqual([7, 7, 7]);
    });

    it('stops headless browsers by default after artifact analysis publication', async () => {
        const manual = await readWorkflow(distributedWorkflowPath);
        const steps = (await readWorkflow(distributedRunnerWorkflowPath)).jobs.run.steps;
        if (!steps) {
            throw new Error('Runner requires its complete phase sequence.');
        }
        expect(manual.on.workflow_dispatch?.inputs?.stop_after_run?.default).toBe(true);
        const uploadIndex = steps.findIndex((step) => step.name === 'Upload distributed analysis');
        const stopIndex = steps.findIndex((step) => step.name === 'Stop headless browsers');
        expect(uploadIndex).toBeGreaterThanOrEqual(0);
        expect(stopIndex).toBeGreaterThan(uploadIndex);
    });

    it.for([distributedRunnerWorkflowPath, '.github/workflows/hetzner-headless-browsers.yml'])(
        'passes browser log verbosity to the headless environment in %s',
        async (workflowPath) => {
            const workflow = await readWorkflow(workflowPath);
            const render = Object.values(workflow.jobs).flatMap((job) => job.steps ?? [])
                .find((step) => step.env?.RALLAR_BLACK_BOX_BROWSER_LOG_LEVEL !== undefined);
            expect(render?.env?.RALLAR_BLACK_BOX_BROWSER_LOG_LEVEL).toBe('${{ inputs.browser_log_level }}');
            const trigger = workflow.on.workflow_call ?? workflow.on.workflow_dispatch;
            expect(trigger?.inputs?.browser_log_level?.default).toBe('warning');
        }
    );

    it.for([distributedRunnerWorkflowPath, '.github/workflows/hetzner-headless-browsers.yml'])(
        'starts the workers of an older commit with its own scripts, which issue run tokens, in %s',
        async (workflowPath, context) => {
            const steps = Object.values((await readWorkflow(workflowPath)).jobs).flatMap((job) => job.steps ?? []);
            const directory = await mkdtemp(path.join(tmpdir(), 'rallar-older-scripts-'));
            context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
            const own = path.join(directory, '.rallar-workflow/scripts/hosted-rallar/controller');
            const older = path.join(directory, 'scripts/hosted-rallar/controller');
            for (const [folder, text] of [[own, 'own'], [older, 'older']] as const) {
                await mkdir(folder, { recursive: true });
                for (
                    const name of [
                        ...startScripts,
                        'rallar-api-rollout-cause.sh',
                        'rallar-public-rollout.sh',
                        '17-export-run-journals.sh',
                        '22-export-own-run-journals.sh'
                    ]
                ) {
                    await writeFile(path.join(folder, name), text);
                }
            }
            await mkdir(path.join(directory, 'host/rallar-controller'), { recursive: true });
            await writeFile(path.join(directory, 'ssh'), '#!/usr/bin/env bash\ncat >/dev/null\n', { mode: 0o755 });
            await writeFile(
                path.join(directory, 'scp'),
                '#!/usr/bin/env bash\n[[ "${*: -1}" == *rallar-controller/ ]] || exit 0\ncp -r -- "${@: -2:1}" "${HOST_HOME}/rallar-controller/"\n',
                { mode: 0o755 }
            );

            await runOwnedTestProcess(context, {
                executable: 'bash',
                args: ['-c', steps.find(({ name }) => name?.startsWith('Copy controller scripts'))?.run ?? 'exit 1'],
                options: {
                    cwd: directory,
                    env: {
                        PATH: `${directory}${path.delimiter}${process.env.PATH ?? ''}`,
                        HOST_HOME: path.join(directory, 'host'),
                        HETZNER_USER: 'user',
                        HETZNER_HOST: 'host',
                        MANIFEST_PATH: 'manifest.json',
                        DISTRIBUTED_RUN_ID: 'run'
                    }
                }
            });

            expect(steps.map((step) => step.with?.path)).toContain('.rallar-workflow');
            for (const name of [...startScripts, 'rallar-public-rollout.sh']) {
                expect(await readFile(path.join(directory, 'host/rallar-controller', name), 'utf8')).toBe('own');
            }
        }
    );

    it('dispatches a checked-in manifest with derived GitHub Action inputs', async (context) => {
        const fixture = await createGhDispatchFixture({
            label: 'rallar-dispatch-gh-',
            secretResponses: { repository: repositorySecretNames, environment: authSecretNames }
        });
        const { stdout } = await runOwnedTestProcess(context, {
            executable: 'bash',
            args: [
                dispatchScriptPath,
                'apps/rallar-black-box/manifests/hetzner/03-rtc-smoke-2-agent.json',
                '--ref',
                'feature/distributed-review-fix',
                '--run-id',
                'manual smoke/run'
            ],
            options: {
                cwd: repoRoot,
                env: fixture.environment
            }
        });

        // The smoke manifest recommends its own terminal timeout, which the dispatch passes unless one is explicit.
        const recommendedTerminalTimeoutSeconds = createHetznerDistributedManifestCatalog()
            .find((entry) => entry.filePath === 'apps/rallar-black-box/manifests/hetzner/03-rtc-smoke-2-agent.json')
            ?.manifest.metadata.recommendedTerminalTimeoutSeconds;
        expect(recommendedTerminalTimeoutSeconds).toBe(263);
        const args = (await readFile(fixture.argsFile, 'utf8')).trim().split('\n');
        expect(args).toEqual([
            'workflow',
            'run',
            'hetzner-distributed-recipe.yml',
            '--ref',
            'feature/distributed-review-fix',
            '-f',
            'manifest_path=apps/rallar-black-box/manifests/hetzner/03-rtc-smoke-2-agent.json',
            '-f',
            'agent_count=2',
            '-f',
            'application_id=rallar-server',
            '-f',
            'workspace_id=default',
            '-f',
            'register_before_login=true',
            '-f',
            'headless_entry=headless',
            '-f',
            'browser_engine=chromium',
            '-f',
            'rollout_before_run=true',
            '-f',
            'install_playwright=true',
            '-f',
            'wait_for_agents=true',
            '-f',
            'ready_timeout_seconds=120',
            '-f',
            `terminal_timeout_seconds=${recommendedTerminalTimeoutSeconds}`,
            '-f',
            'stop_after_run=true',
            '-f',
            'ref=feature/distributed-review-fix',
            '-f',
            'run_id=manual-smoke-run'
        ]);
        expect(stdout).toContain('Dispatched hetzner-distributed-recipe.yml');
        expect(stdout).toContain('03-rtc-smoke-2-agent.json');
        expect(stdout).toContain('Mode     : rollout');
        expect(stdout).toContain('Room     : isolated per run');
        expect(stdout).toContain('Entry    : headless');
        expect(stdout).toContain('Browser  : chromium');
        expect(stdout).toContain('Register : true');
    });

    it('dispatches custom fast-iteration workflow inputs exactly', async (context) => {
        const fixture = await createGhDispatchFixture({ label: 'rallar-dispatch-custom-gh-', secretResponses: completeSecretResponses });
        const { stdout } = await runOwnedTestProcess(context, {
            executable: 'bash',
            args: [
                dispatchScriptPath,
                'apps/rallar-black-box/manifests/hetzner/02-composite-evidence-2-agent.json',
                '--rollout-before-run',
                'no',
                '--install-playwright',
                'on',
                '--wait-for-agents',
                '0',
                '--register-before-login',
                'false',
                '--room-id',
                'operator-room',
                '--ready-timeout-seconds',
                '45',
                '--terminal-timeout-seconds',
                '90',
                '--stop-after-run',
                'false',
                '--run-id',
                'custom-inputs'
            ],
            options: {
                cwd: repoRoot,
                env: fixture.environment
            }
        });

        const args = (await readFile(fixture.argsFile, 'utf8')).trim().split('\n');
        expect(args).toContain('rollout_before_run=false');
        expect(args).toContain('install_playwright=true');
        expect(args).toContain('wait_for_agents=false');
        expect(args).toContain('register_before_login=false');
        expect(args).toContain('room_id=operator-room');
        expect(args).toContain('ready_timeout_seconds=45');
        expect(args).toContain('terminal_timeout_seconds=90');
        expect(args).toContain('stop_after_run=false');
        expect(stdout).toContain('Mode     : custom');
        expect(stdout).toContain('Register : false');
        expect(stdout).toContain('Room     : operator-room (explicit)');
        expect(stdout).toContain('Stop headless: false');
    });

    it('derives terminal timeout and prints load estimate from manifest metadata', async (context) => {
        const fixture = await createGhDispatchFixture({ label: 'rallar-dispatch-manifest-timeout-gh-', secretResponses: completeSecretResponses });
        const manifestPath = 'apps/rallar-black-box/manifests/hetzner/diagnostic/rtc-messages-principal-50-agent-60m-20hz-tree.json';
        const terminalTimeoutSeconds = createHetznerDistributedManifestCatalog()
            .find((entry) => entry.filePath === manifestPath)?.manifest.metadata?.recommendedTerminalTimeoutSeconds;
        const { stdout } = await runOwnedTestProcess(context, {
            executable: 'bash',
            args: [
                dispatchScriptPath,
                manifestPath,
                '--allow-diagnostic',
                '--run-id',
                'long-principal'
            ],
            options: {
                cwd: repoRoot,
                env: fixture.environment
            }
        });

        const args = (await readFile(fixture.argsFile, 'utf8')).trim().split('\n');
        expect(args).toContain(`terminal_timeout_seconds=${terminalTimeoutSeconds}`);
        expect(args).toContain('agent_count=50');
        expect(stdout).toContain(`Timeout  : ${terminalTimeoutSeconds}`);
        expect(stdout).toContain('Topology : RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE=51');
        expect(stdout).toContain('Load     : stream frames=72000, logical fanout=3528000');
    });

    it('refuses topology-specific manifests when rollout is disabled', async (context) => {
        await expect(
            runOwnedTestProcess(context, {
                executable: 'bash',
                args: [
                    dispatchScriptPath,
                    'apps/rallar-black-box/manifests/hetzner/07-rtc-messages-principal-50-agent-30s-20hz-tree.json',
                    '--rollout-before-run',
                    'false',
                    '--run-id',
                    'topology-no-rollout'
                ],
                options: {
                    cwd: repoRoot,
                    env: process.env
                }
            })
        ).rejects.toMatchObject({
            stderr: expect.stringContaining(
                'requires rollout_before_run=true so API RTC topology env can be applied'
            )
        });
    });

    it('refuses non-mesh topology env manifests when rollout is disabled', async (context) => {
        const temporaryRoot = path.join(repoRoot, 'tmp');
        await mkdir(temporaryRoot, { recursive: true });
        const directory = await mkdtemp(path.join(temporaryRoot, 'rallar-dispatch-tree-topology-no-rollout-'));
        onTestFinished(() => rm(directory, { recursive: true, force: true }));
        const manifestPath = path.join(directory, 'tree-topology.json');
        await writeFile(
            manifestPath,
            JSON.stringify({
                targetPolicy: { expectedParticipantCount: 2 },
                group: {
                    groupId: 'topology-tree-room',
                    applicationId: 'rallar-server',
                    workspaceId: 'default'
                },
                metadata: {
                    rtcTopologyEnv: {
                        RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE: '2'
                    }
                }
            })
        );

        await expect(
            runOwnedTestProcess(context, {
                executable: 'bash',
                args: [
                    dispatchScriptPath,
                    manifestPath,
                    '--rollout-before-run',
                    'false',
                    '--run-id',
                    'tree-topology-no-rollout'
                ],
                options: {
                    cwd: repoRoot,
                    env: process.env
                }
            })
        ).rejects.toMatchObject({
            stderr: expect.stringContaining(
                'requires rollout_before_run=true so API RTC topology env can be applied'
            )
        });
    });

    it('validates every supported topology env value before dispatching', async (context) => {
        const temporaryRoot = path.join(repoRoot, 'tmp');
        await mkdir(temporaryRoot, { recursive: true });
        const directory = await mkdtemp(path.join(temporaryRoot, 'rallar-dispatch-invalid-topology-'));
        onTestFinished(() => rm(directory, { recursive: true, force: true }));
        const manifestPath = path.join(directory, 'invalid-topology.json');
        await writeFile(
            manifestPath,
            JSON.stringify({
                targetPolicy: { expectedParticipantCount: 2 },
                group: {
                    groupId: 'invalid-topology-room',
                    applicationId: 'rallar-server',
                    workspaceId: 'default'
                },
                metadata: {
                    rtcTopologyEnv: {
                        RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT: '0'
                    }
                }
            })
        );

        await expect(
            runOwnedTestProcess(context, {
                executable: 'bash',
                args: [dispatchScriptPath, manifestPath, '--run-id', 'invalid-topology'],
                options: {
                    cwd: repoRoot,
                    env: process.env
                }
            })
        ).rejects.toMatchObject({
            stderr: expect.stringContaining(
                'metadata.rtcTopologyEnv.RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT must be a positive integer'
            )
        });
    });

    it('prints all supported topology env values before dispatching', async (context) => {
        const temporaryRoot = path.join(repoRoot, 'tmp');
        await mkdir(temporaryRoot, { recursive: true });
        const fixture = await createGhDispatchFixture({
            label: 'rallar-dispatch-topology-env-',
            parentDirectory: temporaryRoot,
            secretResponses: completeSecretResponses
        });
        const manifestPath = path.join(fixture.directory, 'topology-env.json');

        await writeFile(
            manifestPath,
            JSON.stringify({
                targetPolicy: { expectedParticipantCount: 2 },
                group: {
                    groupId: 'topology-env-room',
                    applicationId: 'rallar-server',
                    workspaceId: 'default'
                },
                metadata: {
                    rtcTopologyEnv: {
                        RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE: '2',
                        RALLAR_RTC_TOPOLOGY_MESH_PARAM_K: '3'
                    }
                }
            })
        );

        const { stdout } = await runOwnedTestProcess(context, {
            executable: 'bash',
            args: [dispatchScriptPath, manifestPath, '--run-id', 'topology-env-values'],
            options: {
                cwd: repoRoot,
                env: fixture.environment
            }
        });

        const args = (await readFile(fixture.argsFile, 'utf8')).trim().split('\n');
        expect(args).toContain('run_id=topology-env-values');
        expect(stdout).toContain(
            'Topology : RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE=2 RALLAR_RTC_TOPOLOGY_MESH_PARAM_K=3'
        );
    });

    it('supports keep-headless as an explicit debug opt-out from cleanup', async (context) => {
        const fixture = await createGhDispatchFixture({ label: 'rallar-dispatch-keep-headless-gh-', secretResponses: completeSecretResponses });
        const { stdout } = await runOwnedTestProcess(context, {
            executable: 'bash',
            args: [
                dispatchScriptPath,
                'apps/rallar-black-box/manifests/hetzner/01-health-2-agent.json',
                '--fast',
                '--keep-headless',
                '--run-id',
                'debug-keep-headless'
            ],
            options: {
                cwd: repoRoot,
                env: fixture.environment
            }
        });

        const args = (await readFile(fixture.argsFile, 'utf8')).trim().split('\n');
        expect(args).toContain('stop_after_run=false');
        expect(args).toContain('run_id=debug-keep-headless');
        expect(stdout).toContain('Stop headless: false');
    });

    it('asks for the API timing logs only when --server-timing is given', async (context) => {
        const fixture = await createGhDispatchFixture({ label: 'rallar-dispatch-server-timing-gh-', secretResponses: completeSecretResponses });
        const { stdout } = await runOwnedTestProcess(context, {
            executable: 'bash',
            args: [
                dispatchScriptPath,
                'apps/rallar-black-box/manifests/hetzner/01-health-2-agent.json',
                '--server-timing',
                '--run-id',
                'timing-on'
            ],
            options: {
                cwd: repoRoot,
                env: fixture.environment
            }
        });

        const args = (await readFile(fixture.argsFile, 'utf8')).trim().split('\n');
        expect(args).toContain('server_timing=true');
        expect(args).toContain('run_id=timing-on');
        expect(stdout).toContain('Timing   : API timing logs on');
    });

    it.for([
        {
            options: [],
            rolledOutTimings: ['false', 'true', 'unknown'],
            statement: 'WILL restart the API: rollout_before_run is true'
        },
        {
            options: ['--fast'],
            rolledOutTimings: ['true', 'unknown'],
            statement: 'MAY restart the API: it will unless the API runs with server timing false.'
        },
        {
            options: ['--fast', '--server-timing'],
            rolledOutTimings: ['false', 'unknown'],
            statement: 'MAY restart the API: it will unless the API runs with server timing true.'
        },
        {
            options: ['--operator-phase', 'prepare'],
            rolledOutTimings: ['false', 'true', 'unknown'],
            statement: 'WILL restart the API: rollout_before_run is true'
        },
        {
            options: ['--operator-phase', 'run'],
            rolledOutTimings: [],
            statement: 'WILL NOT restart the API: operator_phase run rolls nothing out'
        }
    ])('states before the dispatch what the runner then does to the API with $options', async (input, context) => {
        const fixture = await createGhDispatchFixture({ label: 'rallar-dispatch-restart-gh-', secretResponses: completeSecretResponses });
        const { stdout } = await runOwnedTestProcess(context, {
            executable: 'bash',
            args: [dispatchScriptPath, healthManifestPath, '--run-id', 'restart-statement', ...input.options],
            options: { cwd: repoRoot, env: fixture.environment }
        });

        expect(stdout).toContain(`Restart  : ${input.statement}`);
        expect(await readRolloutHostTimings(context, await readDispatchedInputs(fixture.argsFile))).toEqual(input.rolledOutTimings);
    });

    it('claims no rule for a workflow other than the one it knows', async (context) => {
        const fixture = await createGhDispatchFixture({ label: 'rallar-dispatch-other-workflow-gh-' });
        const { stdout } = await runOwnedTestProcess(context, {
            executable: 'bash',
            args: [dispatchScriptPath, healthManifestPath, '--operator-phase', 'run', '--workflow', 'other.yml', '--dry-run'],
            options: { cwd: repoRoot, env: fixture.environment }
        });

        expect(stdout).toContain('Restart  : MAY restart the API: this script knows the rule of hetzner-distributed-recipe.yml only, not of other.yml.');
    });

    it('prints the inputs and the restart statement of a dry run and never calls gh', async (context) => {
        const args = [dispatchScriptPath, healthManifestPath, '--run-id', 'dry-run', '--ref', 'feature/dry', '--room-id', 'owned-room', '--fast'];
        const dispatched = await createGhDispatchFixture({ label: 'rallar-dispatch-real-gh-', secretResponses: completeSecretResponses });
        await runOwnedTestProcess(context, { executable: 'bash', args, options: { cwd: repoRoot, env: dispatched.environment } });
        // Without canned secrets, the stand-in records every call, the secret listing included.
        const dry = await createGhDispatchFixture({ label: 'rallar-dispatch-dry-gh-' });
        const { stdout } = await runOwnedTestProcess(context, {
            executable: 'bash',
            args: [...args, '--dry-run'],
            options: { cwd: repoRoot, env: dry.environment }
        });

        await expect(readFile(dry.argsFile)).rejects.toMatchObject({ code: 'ENOENT' });
        const sentInputs = (await readFile(dispatched.argsFile, 'utf8')).trim().split('\n').filter((argument) => argument.includes('='));
        const printedInputs = stdout.split('\n').filter((line) => /^ {2}\w+=/.test(line)).map((line) => line.trim());
        expect(printedInputs).toEqual(sentInputs);
        expect(stdout).toContain('Restart  : MAY restart the API');
        expect(stdout).toContain('Dry run: nothing was dispatched.');
        expect(stdout).not.toContain('Dispatch');
    });

    it('rejects an unknown operator phase before invoking gh', async (context) => {
        const fixture = await createGhDispatchFixture({ label: 'rallar-dispatch-invalid-phase-gh-' });
        await expect(runOwnedTestProcess(context, {
            executable: 'bash',
            args: [dispatchScriptPath, healthManifestPath, '--operator-phase', 'deploy'],
            options: { cwd: repoRoot, env: fixture.environment }
        })).rejects.toMatchObject({ stderr: expect.stringContaining('operator_phase must be full, prepare, or run. Received: deploy') });
        await expect(readFile(fixture.argsFile)).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('rejects invalid timeout inputs before invoking gh', async (context) => {
        const fixture = await createGhDispatchFixture({ label: 'rallar-dispatch-invalid-timeout-gh-' });
        await expect(
            runOwnedTestProcess(context, {
                executable: 'bash',
                args: [
                    dispatchScriptPath,
                    'apps/rallar-black-box/manifests/hetzner/01-health-2-agent.json',
                    '--ready-timeout-seconds',
                    '0'
                ],
                options: {
                    cwd: repoRoot,
                    env: fixture.environment
                }
            })
        ).rejects.toMatchObject({
            stderr: expect.stringContaining('ready_timeout_seconds must be a positive integer')
        });

        await expect(readFile(fixture.argsFile, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('rejects invalid register-before-login inputs before invoking gh', async (context) => {
        const fixture = await createGhDispatchFixture({ label: 'rallar-dispatch-invalid-register-gh-' });
        await expect(
            runOwnedTestProcess(context, {
                executable: 'bash',
                args: [
                    dispatchScriptPath,
                    'apps/rallar-black-box/manifests/hetzner/01-health-2-agent.json',
                    '--register-before-login',
                    'maybe'
                ],
                options: {
                    cwd: repoRoot,
                    env: fixture.environment
                }
            })
        ).rejects.toMatchObject({
            stderr: expect.stringContaining('register_before_login must be a boolean')
        });

        await expect(readFile(fixture.argsFile, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('rejects invalid stop-after-run inputs before invoking gh', async (context) => {
        const fixture = await createGhDispatchFixture({ label: 'rallar-dispatch-invalid-stop-gh-' });
        await expect(
            runOwnedTestProcess(context, {
                executable: 'bash',
                args: [
                    dispatchScriptPath,
                    'apps/rallar-black-box/manifests/hetzner/01-health-2-agent.json',
                    '--stop-after-run',
                    'maybe'
                ],
                options: {
                    cwd: repoRoot,
                    env: fixture.environment
                }
            })
        ).rejects.toMatchObject({
            stderr: expect.stringContaining('stop_after_run must be a boolean')
        });

        await expect(readFile(fixture.argsFile, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('refuses dispatch before workflow run when required GitHub secrets are missing', async (context) => {
        const fixture = await createGhDispatchFixture({
            label: 'rallar-dispatch-missing-secrets-gh-',
            secretResponses: { repository: repositorySecretNames, environment: repositorySecretNames }
        });
        await expect(
            runOwnedTestProcess(context, {
                executable: 'bash',
                args: [dispatchScriptPath, 'apps/rallar-black-box/manifests/hetzner/01-health-2-agent.json'],
                options: {
                    cwd: repoRoot,
                    env: fixture.environment
                }
            })
        ).rejects.toMatchObject({
            stderr: expect.stringContaining(
                'Missing required GitHub secret(s): RALLAR_BLACK_BOX_USERNAME, RALLAR_BLACK_BOX_PASSWORD'
            )
        });

        await expect(readFile(fixture.argsFile, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('refuses diagnostic manifests unless explicitly allowed', async (context) => {
        await expect(
            runOwnedTestProcess(context, {
                executable: 'bash',
                args: [
                    dispatchScriptPath,
                    'apps/rallar-black-box/manifests/hetzner/diagnostic/expected-failure-1-agent.json'
                ],
                options: {
                    cwd: repoRoot
                }
            })
        ).rejects.toMatchObject({
            stderr: expect.stringContaining('Refusing to dispatch diagnostic manifest')
        });
    });

    it('allows diagnostic manifests with an explicit opt-in', async (context) => {
        const fixture = await createGhDispatchFixture({ label: 'rallar-dispatch-diagnostic-gh-', secretResponses: completeSecretResponses });
        await runOwnedTestProcess(context, {
            executable: 'bash',
            args: [
                dispatchScriptPath,
                'apps/rallar-black-box/manifests/hetzner/diagnostic/barrier-health-2-agent.json',
                '--allow-diagnostic',
                '--run-id',
                'diagnostic-barrier'
            ],
            options: {
                cwd: repoRoot,
                env: fixture.environment
            }
        });

        const args = await readFile(fixture.argsFile, 'utf8');
        expect(args).toContain(
            'manifest_path=apps/rallar-black-box/manifests/hetzner/diagnostic/barrier-health-2-agent.json'
        );
        expect(args).toContain('agent_count=2');
        expect(args).toContain('run_id=diagnostic-barrier');
    });
    it('dispatches a fast manifest run without rollout, Playwright install, or npm ci', async (context) => {
        const fixture = await createGhDispatchFixture({ label: 'rallar-dispatch-fast-gh-', secretResponses: completeSecretResponses });
        const { stdout } = await runOwnedTestProcess(context, {
            executable: 'bash',
            args: [
                dispatchScriptPath,
                'apps/rallar-black-box/manifests/hetzner/01-health-2-agent.json',
                '--ref',
                'main',
                '--run-id',
                'fast-health',
                '--fast'
            ],
            options: {
                cwd: repoRoot,
                env: fixture.environment
            }
        });

        const args = (await readFile(fixture.argsFile, 'utf8')).trim().split('\n');
        expect(args).toContain('rollout_before_run=false');
        expect(args).toContain('install_playwright=false');
        expect(args).toContain('wait_for_agents=true');
        expect(args).toContain('ready_timeout_seconds=60');
        // Fast mode skips setup, not the run: the manifest's own recommendation bounds it.
        expect(args).toContain(`terminal_timeout_seconds=${recommendedTerminalTimeoutSecondsOf('01-health-2-agent')}`);
        expect(args).toContain('register_before_login=true');
        expect(args).toContain('stop_after_run=true');
        expect(args).toContain('run_id=fast-health');
        expect(stdout).toContain('Mode     : fast');
        expect(stdout).toContain('Register : true');
        expect(stdout).toContain('Stop headless: true');
    });

    // Fast mode marked its 180 s explicit, below the recommendations of manifests 03 (263 s), 05b-05e and 17 (392 s).
    it('lets a fast run of a manifest longer than 180 s wait its recommended terminal timeout', async (context) => {
        const fixture = await createGhDispatchFixture({ label: 'rallar-dispatch-fast-long-gh-', secretResponses: completeSecretResponses });
        const { stdout } = await runOwnedTestProcess(context, {
            executable: 'bash',
            args: [
                dispatchScriptPath,
                'apps/rallar-black-box/manifests/hetzner/17-group-assertions-2-agent.json',
                '--run-id',
                'fast-group-assertions',
                '--fast'
            ],
            options: { cwd: repoRoot, env: fixture.environment }
        });

        const args = (await readFile(fixture.argsFile, 'utf8')).trim().split('\n');
        const recommended = recommendedTerminalTimeoutSecondsOf('17-group-assertions-2-agent');
        expect(recommended).toBeGreaterThan(180);
        expect(args).toContain(`terminal_timeout_seconds=${recommended}`);
        expect(stdout).toContain('Mode     : fast');
    });

    it('keeps an explicit terminal timeout given before or after --fast', async (context) => {
        for (const order of [['--terminal-timeout-seconds', '420', '--fast'], ['--fast', '--terminal-timeout-seconds', '420']]) {
            const fixture = await createGhDispatchFixture({ label: 'rallar-dispatch-fast-explicit-gh-', secretResponses: completeSecretResponses });
            const { stdout } = await runOwnedTestProcess(context, {
                executable: 'bash',
                args: [
                    dispatchScriptPath,
                    'apps/rallar-black-box/manifests/hetzner/01-health-2-agent.json',
                    '--run-id',
                    'fast-explicit',
                    ...order
                ],
                options: { cwd: repoRoot, env: fixture.environment }
            });

            const args = (await readFile(fixture.argsFile, 'utf8')).trim().split('\n');
            expect(args, order.join(' ')).toContain('terminal_timeout_seconds=420');
            expect(stdout, order.join(' ')).toContain('Mode     : fast');
        }
    });

    it('falls back to 180 s in fast mode for a manifest that recommends no terminal timeout', async (context) => {
        const fixture = await createGhDispatchFixture({ label: 'rallar-dispatch-fast-fallback-gh-', secretResponses: completeSecretResponses });
        // The script dispatches only a manifest inside the repository; its ignored tmp directory holds this one.
        await mkdir(path.join(repoRoot, 'tmp'), { recursive: true });
        const directory = await mkdtemp(path.join(repoRoot, 'tmp', 'rallar-dispatch-fast-fallback-'));
        context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
        const manifestPath = path.join(directory, 'unrecommended.json');
        await writeFile(
            manifestPath,
            JSON.stringify({
                targetPolicy: { expectedParticipantCount: 2 },
                group: { groupId: 'hetzner-headless-room', applicationId: 'rallar-server', workspaceId: 'default' },
                metadata: {}
            })
        );
        const { stdout } = await runOwnedTestProcess(context, {
            executable: 'bash',
            args: [dispatchScriptPath, manifestPath, '--run-id', 'fast-fallback', '--fast'],
            options: { cwd: repoRoot, env: fixture.environment }
        });

        const args = (await readFile(fixture.argsFile, 'utf8')).trim().split('\n');
        expect(args).toContain('terminal_timeout_seconds=180');
        expect(stdout).toContain('Mode     : fast');
    });
});
