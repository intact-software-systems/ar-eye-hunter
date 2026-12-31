import { mkdir, writeFile } from 'node:fs/promises';

import { PUBLICATION_WORKLOAD_GRANTED_TOPIC_ID } from '../rallar-bb-test/conformance/alm/publication-workload/validate-publication-workload-topic.ts';

import { managedApiDiagnosticSecrets, waitForManagedApiReady } from './managed-api/api-v1-managed-api-readiness.mts';
import {
    requiresManagedPostgresRunDatabase,
    withManagedPostgresRunDatabase
} from './managed-api/api-v1-managed-postgres-run-database.mts';
import {
    startManagedApiServer,
    stopManagedApiServer,
    withManagedPGliteRunStorage,
    type ManagedPGliteRunStorage
} from './managed-api/api-v1-managed-process-lifecycle.mts';
import { configureManagedReplicaLinks } from './managed-api/create-managed-replica-link-environment.mts';
import {
    cutManagedApiDatabaseSessions,
    toManagedApiDatabaseUrl
} from './managed-api/managed-api-database-sessions.mts';
import {
    withManagedApiServerPlans,
    type ManagedApiServerLifecycleControls,
    type ManagedApiServerPlan
} from './managed-api/with-managed-api-server-plans.mts';
import { parseApiV1BlackBoxArgs, type ApiV1BlackBoxOptions } from './parse-api-v1-black-box-options.mts';
import { ManagedApiServerFaults } from './server-faults/managed-api-server-faults.mts';
import { SERVER_FAULTS_URL_ENVIRONMENT_VARIABLE } from './server-faults/server-fault-command.ts';
import { withManagedApiServerFaultEndpoint } from './server-faults/with-managed-api-server-fault-endpoint.mts';
import {
    removeApiV1FairnessProofArtifact,
    verifyApiV1FairnessProof
} from './state-write-evidence/api-v1-fairness-proof.ts';
import { runApiV1RtcTopologyReplayProof } from './topology-replay/api-v1-rtc-topology-replay-proof.mts';

export {
    type BoundedLogTailFile,
    managedApiDiagnosticSecrets,
    readBoundedLogTail,
    type ReadBoundedLogTailOptions,
    waitForManagedApiReady,
    type WaitForManagedApiReadyInput
} from './managed-api/api-v1-managed-api-readiness.mts';
export {
    type ManagedApiServerPlan,
    withManagedApiServerPlans
} from './managed-api/with-managed-api-server-plans.mts';
export {
    type ApiV1BlackBoxBackend,
    type ApiV1BlackBoxOptions,
    parseApiV1BlackBoxArgs
} from './parse-api-v1-black-box-options.mts';

const SCRIPT_DIR = new URL('.', import.meta.url);
const REPO_ROOT = new URL('../../../', SCRIPT_DIR);
const API_ENTRYPOINT = 'apps/api-v1/src/main.ts';
export const API_V1_STATE_WRITE_EVIDENCE_OUTPUT = 'stateWriteEvidence';
const DEFAULT_DATABASE_URL = 'postgres://app:app@localhost:5432/appdb';
const MANAGED_API_CONFIGURATION_PROFILE = 'prod-in-memory';
const MANAGED_API_PASSTHROUGH_NAMES = [
    'RALLAR_APP_INBOX_FINISHED_RETENTION_MS',
    'RALLAR_STATE_EVENT_HEARTBEAT_RETENTION_MS',
    'RALLAR_STATE_EVENT_HISTORY_RETENTION_MS',
    'CORS_ORIGINS',
    'RALLAR_AUTH_CREDENTIAL_SECRET',
    'RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET',
    'RALLAR_EVENT_HANDOVER_WINDOW_MS',
    'RALLAR_NEARBY_JSON',
    'RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON',
    'RALLAR_EVENT_INVITATION_SCOPES_JSON',
    'RALLAR_MATCHMAKING_POLICIES_BY_APPLICATION_JSON',
    'RALLAR_STATE_STRICT_READ_AUTH',
    'RALLAR_LOGIN_IP_RATE_LIMIT',
    'RALLAR_LOGIN_USER_RATE_LIMIT',
    'RALLAR_REGISTRATION_IP_RATE_LIMIT',
    'RALLAR_REGISTRATION_USER_RATE_LIMIT',
    'RALLAR_CRDT_DOCUMENT_TYPE_POLICIES_JSON',
    'RALLAR_GRANTED_WS_TOPICS_JSON',
    'RALLAR_ROOM_SCOPED_WS_TOPICS_JSON',
    'RALLAR_TOURNAMENT_PROFILES_JSON',
    'RALLAR_BLACK_BOX_PGLITE_SNAPSHOT_DIR',
    'RALLAR_BUILD_ID',
    'RALLAR_BUILD_COMMITTED_AT_EPOCH_MS',
    'TZ'
] as const;
/** The build every managed server states on its clock answers; the server-time-build recipe reads the same two values. */
const MANAGED_API_BUILD = {
    id: '0123456789abcdef0123456789abcdef01234567',
    committedAtEpochMs: '1800000000000'
} as const;

export function createApiV1BlackBoxExecutionToken(): string {
    return crypto.randomUUID().replaceAll('-', '').slice(0, 24).toLowerCase();
}

export function toApiV1BlackBoxEnvironment(
    options: ApiV1BlackBoxOptions,
    baseEnv: Record<string, string | undefined>
): Record<string, string> {
    const env = toApiV1RecipeEndpointEnvironment(options, baseEnv);
    env.RALLAR_DIRECTORY_BROWSER_ORIGIN = env.RALLAR_DIRECTORY_BROWSER_ORIGIN ?? 'https://browser.example.test';
    env.CORS_ORIGINS = env.CORS_ORIGINS ?? env.RALLAR_DIRECTORY_BROWSER_ORIGIN;
    env.RALLAR_BB_RUN_ID = options.runId;
    env.RALLAR_BB_EXECUTION_TOKEN = createApiV1BlackBoxExecutionToken();
    env.RALLAR_STATE_WRITE_EVIDENCE_OUTPUT = API_V1_STATE_WRITE_EVIDENCE_OUTPUT;
    env.RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON = '[]';
    env.RALLAR_TOURNAMENT_PROFILES_JSON = env.RALLAR_TOURNAMENT_PROFILES_JSON ?? JSON.stringify([{
        scope: { applicationId: 'black-box-tournaments', workspaceId: 'default' },
        rulesId: 'black-box-native-v1',
        noShowGraceMs: 1000,
        gameLifecycleTopic: 'app:black-box:tournament-start'
    }]);
    env.RALLAR_API_CONFIGURATION_PROFILE = MANAGED_API_CONFIGURATION_PROFILE;
    env.RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET = env.RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET ??
        'local-api-v1-black-box-operator-secret';
    env.RALLAR_AUTH_CREDENTIAL_SECRET = env.RALLAR_AUTH_CREDENTIAL_SECRET ??
        'local-api-v1-black-box-auth-credential-secret-v1';
    env.RALLAR_LOGIN_IP_RATE_LIMIT = env.RALLAR_LOGIN_IP_RATE_LIMIT ?? '100';
    env.RALLAR_LOGIN_USER_RATE_LIMIT = env.RALLAR_LOGIN_USER_RATE_LIMIT ?? '100';
    // The corpus registers a fresh principal set per recipe, so the product
    // defaults (20 per IP, 5 per username) are reached well before the suite is.
    env.RALLAR_REGISTRATION_IP_RATE_LIMIT = env.RALLAR_REGISTRATION_IP_RATE_LIMIT ?? '500';
    env.RALLAR_REGISTRATION_USER_RATE_LIMIT = env.RALLAR_REGISTRATION_USER_RATE_LIMIT ?? '100';
    env.RALLAR_CRDT_DOCUMENT_TYPE_POLICIES_JSON = env.RALLAR_CRDT_DOCUMENT_TYPE_POLICIES_JSON ??
        '[{"documentType":"black-box-map","rollout":"production"}]';
    // The publication workload sends live publications, which a server refuses on an outbox topic (D482).
    env.RALLAR_GRANTED_WS_TOPICS_JSON = env.RALLAR_GRANTED_WS_TOPICS_JSON ?? JSON.stringify([
        { topicId: 'room.bb-granted-feed', fanout: 'outbox', serverProducerIds: [] },
        { topicId: PUBLICATION_WORKLOAD_GRANTED_TOPIC_ID, fanout: 'live-only', serverProducerIds: [] }
    ]);
    if (!options.recipesOnly) {
        env.RALLAR_BUILD_ID = env.RALLAR_BUILD_ID ?? MANAGED_API_BUILD.id;
        env.RALLAR_BUILD_COMMITTED_AT_EPOCH_MS = env.RALLAR_BUILD_COMMITTED_AT_EPOCH_MS ??
            MANAGED_API_BUILD.committedAtEpochMs;
        // A process on PostgreSQL pub/sub does not start without its links; the others are given none.
        env.RALLAR_BB_REPLICA_LINK_MODE = options.backend === 'postgres' ? 'mutual-tls' : 'disabled';
    }

    if (options.backend === 'postgres') {
        env.RALLAR_SQL_BACKEND = 'postgres';
        env.RALLAR_PGLITE_SCHEMA_INIT = 'disabled';
        env.RALLAR_DB_PUBSUB = 'postgres';
        env.DATABASE_URL = env.DATABASE_URL ?? DEFAULT_DATABASE_URL;
    }
    else {
        env.TZ = 'UTC';
        env.RALLAR_SQL_BACKEND = options.backend;
        delete env.RALLAR_PGLITE_DATA_DIR;
        delete env.RALLAR_PGLITE_SCHEMA_INIT;
        delete env.RALLAR_DB_PUBSUB;
        delete env.DATABASE_URL;
    }

    return env;
}

function toApiV1RecipeEndpointEnvironment(
    options: ApiV1BlackBoxOptions,
    baseEnv: Readonly<Record<string, string | undefined>>
): Record<string, string> {
    const env: Record<string, string> = Object.fromEntries(
        Object.entries(baseEnv).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    );
    env.PORT = String(options.port);
    for (const [prefix, scheme] of [['RALLAR_API_BASE_URL', 'http'], ['RALLAR_WS_BASE_URL', 'ws']]) {
        const primary = options.recipesOnly
            ? (env[prefix] ?? `${scheme}://127.0.0.1:${options.port}`)
            : `${scheme}://127.0.0.1:${options.port}`;
        env[prefix] = primary;
        for (
            const [suffix, port] of [
                ['_SECONDARY', options.secondaryPort],
                ['_TERTIARY', options.tertiaryPort]
            ] as const
        ) {
            const name = `${prefix}${suffix}`;
            env[name] = options.recipesOnly
                ? (env[name] ?? primary)
                : `${scheme}://127.0.0.1:${port ?? options.port}`;
        }
    }
    return env;
}

export function toManagedApiServerPlans(
    options: ApiV1BlackBoxOptions,
    env: Record<string, string>,
    artifactDir: string
): readonly ManagedApiServerPlan[] {
    const root = artifactDir.replace(/\/+$/, '');
    return [
        {
            port: options.port,
            baseUrl: `http://127.0.0.1:${options.port}`,
            logPath: `${root}/api-v1-server.log`,
            env: toManagedApiServerEnvironment(options, env, options.port)
        },
        ...(options.secondaryPort === undefined
            ? []
            : [
                {
                    port: options.secondaryPort,
                    baseUrl: `http://127.0.0.1:${options.secondaryPort}`,
                    logPath: `${root}/api-v1-server-secondary.log`,
                    env: toManagedApiServerEnvironment(options, env, options.secondaryPort)
                }
            ]),
        ...(options.tertiaryPort === undefined
            ? []
            : [
                {
                    port: options.tertiaryPort,
                    baseUrl: `http://127.0.0.1:${options.tertiaryPort}`,
                    logPath: `${root}/api-v1-server-tertiary.log`,
                    env: toTertiaryManagedApiServerEnvironment(options, env, options.tertiaryPort)
                }
            ])
    ];
}

function toTertiaryManagedApiServerEnvironment(
    options: ApiV1BlackBoxOptions,
    env: Record<string, string>,
    port: number
): Record<string, string> {
    const tertiary = toManagedApiServerEnvironment(options, env, port);
    if (
        options.profile !== 'api-v1-black-box-topology-replay' &&
        options.clusterProfile !== 'api-v1-black-box-topology-replay'
    ) {
        return tertiary;
    }
    return {
        ...tertiary,
        RALLAR_API_QUEUE_WORKERS: 'disabled',
        RALLAR_DB_PUBSUB: 'disabled',
        RALLAR_RTC_TOPOLOGY_REPLAY: 'enabled'
    };
}

function toManagedApiServerEnvironment(
    options: ApiV1BlackBoxOptions,
    env: Record<string, string>,
    port: number
): Record<string, string> {
    const childEnvironment: Record<string, string> = {
        RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON: '[]',
        RALLAR_API_CONFIGURATION_PROFILE: MANAGED_API_CONFIGURATION_PROFILE,
        PORT: String(port),
        RALLAR_API_BASE_URL: `http://127.0.0.1:${port}`,
        RALLAR_WS_BASE_URL: `ws://127.0.0.1:${port}`
    };
    for (const name of MANAGED_API_PASSTHROUGH_NAMES) {
        const value = env[name];
        if (value !== undefined) {
            childEnvironment[name] = value;
        }
    }
    if (options.backend === 'postgres') {
        childEnvironment.RALLAR_SQL_BACKEND = 'postgres';
        childEnvironment.RALLAR_PGLITE_SCHEMA_INIT = 'disabled';
        childEnvironment.RALLAR_DB_PUBSUB = 'postgres';
        childEnvironment.DATABASE_URL = toManagedApiDatabaseUrl(
            requireManagedApiEnvironmentValue(env, 'DATABASE_URL'),
            `rallar-bb-api-${port}`
        );
    }
    else if (options.backend === 'pglite-file') {
        childEnvironment.RALLAR_SQL_BACKEND = 'pglite-file';
        childEnvironment.RALLAR_PGLITE_DATA_DIR = requireManagedApiEnvironmentValue(
            env,
            'RALLAR_PGLITE_DATA_DIR'
        );
    }
    return childEnvironment;
}

function requireManagedApiEnvironmentValue(
    environment: Readonly<Record<string, string>>,
    name: string
): string {
    const value = environment[name];
    if (value === undefined) {
        throw new Error(`Managed API-v1 ${name} is required.`);
    }
    return value;
}

export function toApiV1ServerCommand(_options: ApiV1BlackBoxOptions): readonly string[] {
    // The managed server's child environment is minimal and omits PATH, so resolve the runtime by
    // absolute path rather than the literal `bun` (Bun.spawn does not inject a default PATH). The plan's
    // env is complete, so the repo root's developer env files must not be read.
    return [process.execPath, '--no-env-file', 'run', API_ENTRYPOINT];
}

function toRecipeMatrixCommand(
    options: ApiV1BlackBoxOptions,
    artifactDir: string
): readonly string[] {
    return [
        'bun',
        'run',
        'packages/shared-test/black-box-runner/recipe-matrix.mts',
        `--profile=${options.profile}`,
        ...(options.requireGates ? ['--require-gates'] : []),
        ...toShardArguments(options),
        `--artifact-dir=${artifactDir}`
    ];
}

export function toClusterRecipeMatrixCommand(
    options: ApiV1BlackBoxOptions,
    artifactDir: string
): readonly string[] {
    return [
        'bun',
        'run',
        'packages/shared-test/black-box-runner/recipe-matrix.mts',
        `--profile=${options.clusterProfile}`,
        ...(options.requireGates ? ['--require-gates'] : []),
        ...toShardArguments(options),
        `--artifact-dir=${artifactDir.replace(/\/+$/, '')}/cluster`
    ];
}

export function toRecipeMatrixCommands(
    options: ApiV1BlackBoxOptions,
    artifactDir: string
): readonly (readonly string[])[] {
    return [
        ...(options.clusterOnly ? [] : [toRecipeMatrixCommand(options, artifactDir)]),
        ...(options.tertiaryPort === undefined || options.standardOnly
            ? []
            : [toClusterRecipeMatrixCommand(options, artifactDir)])
    ];
}

function toShardArguments(options: ApiV1BlackBoxOptions): readonly string[] {
    return options.shard === undefined ? [] : [`--shard=${options.shard.index}/${options.shard.count}`];
}

function repoRootPath(): string {
    return decodeURIComponent(REPO_ROOT.pathname);
}

function resolveArtifactDir(path: string): string {
    if (path.startsWith('/')) {
        return path;
    }

    return new URL(path.replaceAll('\\', '/') + '/', `file://${process.cwd().replace(/\/$/, '')}/`)
        .pathname;
}

async function runCommand(command: readonly string[], env: Record<string, string>): Promise<void> {
    const [program, ...args] = command;
    const child = Bun.spawn({
        cmd: [program, ...args],
        cwd: repoRootPath(),
        env,
        stdout: 'pipe',
        stderr: 'pipe'
    });
    const [stdout, stderr, exitCode] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited
    ]);
    if (stdout.trim()) {
        console.log(stdout);
    }
    if (stderr.trim()) {
        console.error(stderr);
    }

    if (exitCode !== 0) {
        throw new Error(`${command.join(' ')} failed with exit code ${exitCode}`);
    }
}

async function runRecipeMatrix(
    options: ApiV1BlackBoxOptions,
    env: Record<string, string>,
    artifactDir: string
): Promise<void> {
    for (const command of toRecipeMatrixCommands(options, artifactDir)) {
        await runCommand(command, env);
    }
}

/** A run that manages its API servers lets its recipes fault them; a recipes-only run manages none. */
async function runRecipeMatrixWithServerFaults(input: ManagedApiProofOrRecipeInput): Promise<void> {
    if (input.options.recipesOnly) {
        await runRecipeMatrix(input.options, input.env, input.artifactDir);
        return;
    }
    const faults = new ManagedApiServerFaults({
        plans: input.serverPlans,
        controls: input.controls,
        cutDatabaseSessions: input.options.backend === 'postgres'
            ? async (plan) =>
                await cutManagedApiDatabaseSessions(requireManagedApiEnvironmentValue(plan.env, 'DATABASE_URL'))
            : undefined
    });
    await withManagedApiServerFaultEndpoint(faults, async (url) =>
        await runRecipeMatrix(
            input.options,
            { ...input.env, [SERVER_FAULTS_URL_ENVIRONMENT_VARIABLE]: url },
            input.artifactDir
        ));
}

interface ManagedApiProofOrRecipeInput {
    readonly options: ApiV1BlackBoxOptions;
    readonly env: Record<string, string>;
    readonly artifactDir: string;
    readonly serverPlans: readonly ManagedApiServerPlan[];
    readonly controls: ManagedApiServerLifecycleControls;
}

async function runManagedProofOrRecipeMatrix(input: ManagedApiProofOrRecipeInput): Promise<void> {
    if (
        input.options.profile !== 'api-v1-black-box-topology-replay' &&
        input.options.clusterProfile !== 'api-v1-black-box-topology-replay'
    ) {
        await runRecipeMatrixWithServerFaults(input);
        return;
    }
    const [primaryPlan, secondaryPlan, tertiaryPlan] = input.serverPlans;
    if (!primaryPlan || !secondaryPlan || !tertiaryPlan || input.serverPlans.length !== 3) {
        throw new Error('RTC topology replay proof requires exactly three managed API plans.');
    }
    const databaseUrl = input.env.DATABASE_URL;
    if (!databaseUrl) {
        throw new Error('RTC topology replay proof requires DATABASE_URL.');
    }
    await runApiV1RtcTopologyReplayProof({
        env: input.env,
        databaseUrl,
        executionToken: input.env.RALLAR_BB_EXECUTION_TOKEN,
        artifactDir: input.artifactDir,
        primaryPlan,
        secondaryPlan,
        tertiaryPlan,
        controls: input.controls
    });
}

export interface WithPreparedApiV1BlackBoxArtifactsInput<Result> {
    readonly artifactDir: string;
    readonly run: () => Promise<Result>;
}

/**
 * Establishes the artifact boundary before any managed backend, migration,
 * server, or recipe work begins. A failed run may retain current diagnostics,
 * but it can never leave an earlier fairness proof looking current.
 */
export async function withPreparedApiV1BlackBoxArtifacts<Result>(
    input: WithPreparedApiV1BlackBoxArtifactsInput<Result>
): Promise<Result> {
    await mkdir(input.artifactDir, { recursive: true });
    await removeApiV1FairnessProofArtifact(input.artifactDir);
    return await input.run();
}

async function main(): Promise<void> {
    const options = parseApiV1BlackBoxArgs(process.argv.slice(2));
    const env = toApiV1BlackBoxEnvironment(options, process.env);
    const artifactDir = resolveArtifactDir(options.artifactDir);
    const runWithStorage = async (
        pgliteStorage: ManagedPGliteRunStorage | undefined
    ): Promise<void> => {
        const runEnvironment = pgliteStorage
            ? toManagedPGliteRunEnvironment(options, env, pgliteStorage)
            : env;
        const configuredPlans = toManagedApiServerPlans(options, runEnvironment, artifactDir);
        const serverPlans = options.recipesOnly
            ? configuredPlans
            : configureManagedReplicaLinks(configuredPlans, artifactDir, runEnvironment);
        if (options.runMigrations) {
            await runCommand(['npm', 'run', 'db:migrate'], runEnvironment);
        }
        await withManagedApiServerPlans(
            {
                plans: options.recipesOnly ? [] : serverPlans,
                serverCommand: toApiV1ServerCommand(options),
                repoRootPath: repoRootPath(),
                artifactDir
            },
            {
                writeEmptyLogFile: async (path) => await writeFile(path, ''),
                startServer: startManagedApiServer,
                waitForReady: waitForManagedApiReady,
                toDiagnosticSecrets: managedApiDiagnosticSecrets,
                runRecipes: async (controls) =>
                    await runManagedProofOrRecipeMatrix({
                        options,
                        env: runEnvironment,
                        artifactDir,
                        serverPlans,
                        controls
                    }),
                verifyFairness: async (fairnessArtifactDir, serverLogPaths) => {
                    await verifyApiV1FairnessProof(fairnessArtifactDir, serverLogPaths);
                },
                stopServer: stopManagedApiServer
            }
        );
    };
    await withPreparedApiV1BlackBoxArtifacts({
        artifactDir,
        run: async () => await runManagedBlackBoxBackend(options, env, runWithStorage)
    });
}

async function runManagedBlackBoxBackend(
    options: ApiV1BlackBoxOptions,
    env: Record<string, string>,
    runWithStorage: (storage: ManagedPGliteRunStorage | undefined) => Promise<void>
): Promise<void> {
    if (options.backend !== 'postgres' && !options.recipesOnly) {
        await withManagedPGliteRunStorage(runWithStorage);
    }
    else if (requiresManagedPostgresRunDatabase(options)) {
        if (!env.DATABASE_URL) {
            throw new Error('Managed PostgreSQL isolation requires DATABASE_URL.');
        }
        await withManagedPostgresRunDatabase(env.DATABASE_URL, options.runId, async (databaseUrl) => {
            env.DATABASE_URL = databaseUrl;
            await runWithStorage(undefined);
        });
    }
    else {
        await runWithStorage(undefined);
    }
}

export function toManagedPGliteRunEnvironment(
    options: ApiV1BlackBoxOptions,
    environment: Readonly<Record<string, string>>,
    storage: Pick<ManagedPGliteRunStorage, 'dataDir' | 'snapshotDir'>
): Record<string, string> {
    if (options.backend === 'postgres') {
        throw new Error('Managed PGlite storage requires a PGlite backend.');
    }
    const runEnvironment: Record<string, string> = {
        ...environment,
        RALLAR_BLACK_BOX_PGLITE_SNAPSHOT_DIR: storage.snapshotDir
    };
    if (options.backend === 'pglite-file') {
        runEnvironment.RALLAR_PGLITE_DATA_DIR = storage.dataDir;
    }
    else {
        delete runEnvironment.RALLAR_PGLITE_DATA_DIR;
    }
    return runEnvironment;
}

const importMeta = import.meta as ImportMeta & { main?: boolean; };

if (importMeta.main) {
    main().catch((error) => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exit(1);
    });
}
