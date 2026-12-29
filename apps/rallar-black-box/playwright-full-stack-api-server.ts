import path from 'node:path';
import { isApiJsonObject } from '../../packages/shared/api/api-json-value.ts';

import {
    readFullStackRtcIceFixtureRequests,
    type ReadFullStackRtcIceFixtureRequestsInput
} from '../../packages/shared-test/black-box-runner/fixtures/read-full-stack-rtc-ice-fixture-requests.ts';
import {
    FULL_STACK_MEMORY_API_START_TIMEOUT_MS,
    FULL_STACK_POSTGRES_API_START_TIMEOUT_MS
} from '../../packages/shared-test/rallar-bb-test/browser-test-budgets/full-stack-web-server-start-timeouts.ts';
import { ALM_CONFORMANCE_GRANTED_TOPIC_ID } from '../../packages/shared-test/rallar-bb-test/conformance/alm/alm-conformance-step-identities.ts';
import { PUBLICATION_WORKLOAD_GRANTED_TOPIC_ID } from '../../packages/shared-test/rallar-bb-test/conformance/alm/publication-workload/validate-publication-workload-topic.ts';
import { ALM_CONFORMANCE_ROOM_SCOPED_TOPIC_ID } from '../../packages/shared-test/rallar-bb-test/conformance/alm/scenarios/topic-policy/room-scoped-send-without-room.ts';

import { toFullStackApiListenBaseUrl } from './playwright-full-stack-api-listen-address.ts';

/**
 * How long the timed full-stack API may take to stop gracefully once Playwright stops it. It runs after the tests, so
 * it counts against the job, not any test's timeout.
 */
const FULL_STACK_API_GRACEFUL_SHUTDOWN_TIMEOUT_MS = 7_000;

export type FullStackApiServerMode = typeof FULL_STACK_API_SERVER_MODES[number];

export interface FullStackApiV1WebServer {
    readonly command: string;
    readonly url: string;
    readonly reuseExistingServer: boolean;
    readonly timeout: number;
    readonly gracefulShutdown?: { readonly signal: 'SIGTERM'; readonly timeout: number; };
}

export interface DefaultFullStackApiV1WebServerInput {
    readonly mode?: FullStackApiServerMode;
    readonly apiBaseUrl?: string;
    /** As `FullStackApiV1WebServerInput.apiListenPort`; absent, the API listens on the port it advertises. */
    readonly apiListenPort?: number;
    readonly spaBaseUrl?: string;
    readonly reuseExistingServer?: boolean;
    readonly requireFreshPostgres?: boolean;
    readonly timingCaptureDirectory?: string;
    readonly appInboxPhaseTiming?: boolean;
    readonly environment?: Readonly<NodeJS.ProcessEnv>;
    readonly admittedRtcCaseId?: ReadFullStackRtcIceFixtureRequestsInput['admittedCaseId'];
}

export interface FullStackApiV1WebServerInput {
    readonly mode: FullStackApiServerMode;
    /** The address the API advertises in `/api/config` and the pages are given. */
    readonly apiBaseUrl: string;
    /**
     * The port the API process listens on. When it is not the advertised address's, a relay stands on the advertised
     * port and passes connections on to this one (D1322).
     */
    readonly apiListenPort: number;
    readonly spaBaseUrl: string;
    readonly reuseExistingServer: boolean;
    readonly requireFreshPostgres: boolean;
    readonly timingCaptureDirectory?: string;
    readonly appInboxPhaseTiming: boolean;
    readonly environment: Readonly<NodeJS.ProcessEnv>;
    readonly admittedRtcCaseId: ReadFullStackRtcIceFixtureRequestsInput['admittedCaseId'];
}

export interface FullStackReadinessHttpEvidence {
    readonly service: 'API' | 'control';
    readonly ok: boolean;
    readonly status: number;
    readonly statusText: string;
}

export type FullStackConfiguredServiceProbe =
    | Readonly<{ kind: 'unavailable'; }>
    | Readonly<{
        kind: 'reachable';
        ok: boolean;
        status: number;
        statusText: string;
        readJson(): Promise<unknown>;
    }>;

export interface FullStackConfiguredServiceEvidenceInput {
    readonly api: FullStackConfiguredServiceProbe;
    readonly control: FullStackConfiguredServiceProbe;
    readonly expectedApiBaseUrl: string;
}

interface ApiCommandInput {
    readonly apiBaseUrl: string;
    readonly apiListenPort: number;
    readonly spaBaseUrl: string;
    readonly apiInvocation: string;
}

interface MemoryApiCommandInput extends ApiCommandInput {
    readonly iceRequests: number;
}

const FULL_STACK_API_SERVER_MODES = [
    'postgres',
    'memory'
] as const;

const DEFAULT_API_BASE_URL = 'http://localhost:8080';
const DEFAULT_SPA_BASE_URL = 'http://localhost:5176';
const CO_LOCATED_AGENT_CEILING = 50;
const AUTH_REQUESTS_PER_CO_LOCATED_AGENT_PER_WINDOW = 4;
const CO_LOCATED_AUTH_IP_RATE_LIMIT = CO_LOCATED_AGENT_CEILING * AUTH_REQUESTS_PER_CO_LOCATED_AGENT_PER_WINDOW;
/** The processes of a cluster share the certificates of this directory of the repository. */
const REPLICA_LINK_DIRECTORY = 'tmp/full-stack-api';
const REQUIRE_LAUNCHING_DATABASE_URL =
    ': "${DATABASE_URL:?must be set in the launching environment; the local Postgres API loads no env files}"';

export function readFullStackApiServerMode(
    env: Readonly<NodeJS.ProcessEnv> = process.env
): FullStackApiServerMode {
    const raw = env.RALLAR_BLACK_BOX_API_MODE?.trim();
    if (!raw) {
        return 'postgres';
    }

    if (isFullStackApiServerMode(raw)) {
        return raw;
    }

    throw new Error(
        `RALLAR_BLACK_BOX_API_MODE must be one of ${FULL_STACK_API_SERVER_MODES.join(', ')}. Received: ${raw}`
    );
}

export function readFullStackApiBaseUrl(
    env: Readonly<NodeJS.ProcessEnv> = process.env
): string {
    return normalizeBaseUrl(env.VITE_RALLAR_API_BASE_URL ?? DEFAULT_API_BASE_URL);
}

export function readFullStackSpaBaseUrl(
    env: Readonly<NodeJS.ProcessEnv> = process.env
): string {
    return normalizeBaseUrl(env.VITE_RALLAR_SPA_BASE_URL ?? DEFAULT_SPA_BASE_URL);
}

export function createDefaultFullStackApiV1WebServer(
    input: DefaultFullStackApiV1WebServerInput = {}
): FullStackApiV1WebServer {
    const environment = input.environment ?? process.env;
    const apiBaseUrl = input.apiBaseUrl ?? readFullStackApiBaseUrl(environment);
    return createFullStackApiV1WebServer({
        mode: input.mode ?? readFullStackApiServerMode(environment),
        apiBaseUrl,
        apiListenPort: input.apiListenPort ?? portFromBaseUrl(apiBaseUrl),
        spaBaseUrl: input.spaBaseUrl ?? readFullStackSpaBaseUrl(environment),
        reuseExistingServer: input.reuseExistingServer ?? true,
        requireFreshPostgres: input.requireFreshPostgres ?? false,
        timingCaptureDirectory: input.timingCaptureDirectory,
        appInboxPhaseTiming: input.appInboxPhaseTiming ?? true,
        environment,
        admittedRtcCaseId: input.admittedRtcCaseId ?? null
    });
}

export function createFullStackApiV1WebServer(
    input: FullStackApiV1WebServerInput
): FullStackApiV1WebServer {
    const { mode } = input;
    if (input.requireFreshPostgres && mode !== 'postgres') {
        throw new Error('Fresh Postgres API isolation requires mode postgres.');
    }
    const apiBaseUrl = normalizeBaseUrl(input.apiBaseUrl);
    const { apiListenPort } = input;
    const spaBaseUrl = normalizeBaseUrl(input.spaBaseUrl);

    const apiInvocation = toFullStackApiInvocation(input);
    const iceRequests = mode === 'memory'
        ? readFullStackRtcIceFixtureRequests({
            environment: input.environment,
            admittedCaseId: input.admittedRtcCaseId
        })
        : 20;
    return {
        command: mode === 'memory'
            ? createMemoryApiCommand({ apiBaseUrl, apiListenPort, spaBaseUrl, apiInvocation, iceRequests })
            : createPostgresApiCommand({ apiBaseUrl, apiListenPort, spaBaseUrl, apiInvocation }),
        // Playwright probes before any relay opens, so readiness is read where the API itself listens.
        url: `${toFullStackApiListenBaseUrl(apiBaseUrl, apiListenPort)}/api/config`,
        reuseExistingServer:
            mode === 'memory' || input.requireFreshPostgres === true || input.timingCaptureDirectory !== undefined
                ? false
                : input.reuseExistingServer,
        timeout: mode === 'memory' ? FULL_STACK_MEMORY_API_START_TIMEOUT_MS : FULL_STACK_POSTGRES_API_START_TIMEOUT_MS,
        ...(input.timingCaptureDirectory === undefined
            ? {}
            : {
                gracefulShutdown: { signal: 'SIGTERM' as const, timeout: FULL_STACK_API_GRACEFUL_SHUTDOWN_TIMEOUT_MS }
            })
    };
}

export function assertFullStackApiConfigEvidence(
    value: unknown,
    expectedApiBaseUrl: string
): void {
    if (!isApiJsonObject(value)) {
        throw new Error('Configured API configuration must be a JSON object.');
    }
    const apiBaseUrl = normalizeBaseUrl(expectedApiBaseUrl);
    if (value.apiBaseUrl !== apiBaseUrl) {
        throw new Error(
            `Configured API apiBaseUrl must be ${apiBaseUrl}. Received: ${String(value.apiBaseUrl)}`
        );
    }
    const wsBaseUrl = toWsBaseUrl(apiBaseUrl);
    if (value.wsBaseUrl !== wsBaseUrl) {
        throw new Error(
            `Configured API wsBaseUrl must be ${wsBaseUrl}. Received: ${String(value.wsBaseUrl)}`
        );
    }
    if (
        !isApiJsonObject(value.endpoints) ||
        typeof value.endpoints.createWs !== 'string' ||
        value.endpoints.createWs.trim().length === 0
    ) {
        throw new Error(
            'Configured API endpoints.createWs must be a non-empty string.'
        );
    }
}

export function assertFullStackReadinessHttpEvidence(
    input: FullStackReadinessHttpEvidence
): void {
    if (!input.ok) {
        throw new Error(
            `Configured ${input.service} readiness returned HTTP ${input.status} ${input.statusText}.`
        );
    }
}

export function assertFullStackControlHealthEvidence(value: unknown): void {
    if (!isApiJsonObject(value)) {
        throw new Error('Configured control health must be a JSON object.');
    }
    if (value.ok !== true) {
        throw new Error(`Configured control health ok must be true. Received: ${String(value.ok)}`);
    }
    if (value.app !== 'rallar-black-box-control-server') {
        throw new Error(
            `Configured control health app must be rallar-black-box-control-server. Received: ${String(value.app)}`
        );
    }
    if (value.protocolVersion !== 1) {
        throw new Error(
            `Configured control health protocolVersion must be 1. Received: ${String(value.protocolVersion)}`
        );
    }
}

export async function evaluateFullStackConfiguredServiceEvidence(
    input: FullStackConfiguredServiceEvidenceInput
): Promise<'ready' | 'unavailable'> {
    if (input.api.kind === 'reachable') {
        assertFullStackReadinessHttpEvidence({
            service: 'API',
            ok: input.api.ok,
            status: input.api.status,
            statusText: input.api.statusText
        });
        assertFullStackApiConfigEvidence(
            await input.api.readJson(),
            input.expectedApiBaseUrl
        );
    }
    if (input.control.kind === 'reachable') {
        assertFullStackReadinessHttpEvidence({
            service: 'control',
            ok: input.control.ok,
            status: input.control.status,
            statusText: input.control.statusText
        });
        assertFullStackControlHealthEvidence(await input.control.readJson());
    }
    return input.api.kind === 'unavailable' || input.control.kind === 'unavailable'
        ? 'unavailable'
        : 'ready';
}

export function createFullStackApiProfileEnvironment(): Readonly<Record<string, string>> {
    // The publication workload sends live publications, which a server refuses on an outbox topic (D482).
    const grantedTopics = [
        { topicId: ALM_CONFORMANCE_GRANTED_TOPIC_ID, fanout: 'outbox', serverProducerIds: [] },
        { topicId: PUBLICATION_WORKLOAD_GRANTED_TOPIC_ID, fanout: 'live-only', serverProducerIds: [] }
    ];
    return {
        RALLAR_API_CONFIGURATION_PROFILE: 'prod-in-memory',
        RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON: '[]',
        RALLAR_LOGIN_USER_RATE_LIMIT: '100',
        RALLAR_REGISTRATION_IP_RATE_LIMIT: String(CO_LOCATED_AUTH_IP_RATE_LIMIT),
        RALLAR_LOGIN_IP_RATE_LIMIT: String(CO_LOCATED_AUTH_IP_RATE_LIMIT),
        RALLAR_AUTH_CREDENTIAL_SECRET: 'local-rallar-full-stack-auth-credential-secret-v1',
        RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET: 'local-rallar-full-stack-operator-secret-v1',
        RALLAR_GRANTED_WS_TOPICS_JSON: JSON.stringify(grantedTopics),
        RALLAR_ROOM_SCOPED_WS_TOPICS_JSON: JSON.stringify([{
            topicId: ALM_CONFORMANCE_ROOM_SCOPED_TOPIC_ID,
            fanout: 'none'
        }])
    };
}

function toFullStackApiProfileEnvBlock(): string {
    return Object.entries(createFullStackApiProfileEnvironment())
        .map(([name, value]) => `${name}=${toShellValue(value)}`).join(' ');
}

function toShellValue(value: string): string {
    return /^[a-zA-Z0-9_./:-]+$/.test(value) ? value : '\'' + value.replaceAll('\'', '\'\\\'\'') + '\'';
}

export function portFromBaseUrl(apiBaseUrl: string): number {
    const url = new URL(apiBaseUrl);
    if (url.port) {
        return Number(url.port);
    }

    return url.protocol === 'https:' ? 443 : 80;
}

function createFullStackApiUrlEnvBlock(apiBaseUrl: string): string {
    const normalizedApiBaseUrl = normalizeBaseUrl(apiBaseUrl);
    return [
        `RALLAR_API_BASE_URL=${toShellValue(normalizedApiBaseUrl)}`,
        `RALLAR_WS_BASE_URL=${toShellValue(toWsBaseUrl(normalizedApiBaseUrl))}`
    ].join(' ');
}

function createFullStackSpaCorsOrigins(spaBaseUrl: string): string {
    const normalizedSpaBaseUrl = normalizeBaseUrl(spaBaseUrl);
    const url = new URL(normalizedSpaBaseUrl);
    const origins = [url.origin];
    if (url.hostname === 'localhost') {
        url.hostname = '127.0.0.1';
        origins.push(url.origin);
    }
    else if (url.hostname === '127.0.0.1') {
        url.hostname = 'localhost';
        origins.push(url.origin);
    }
    return origins.join(',');
}

function createMemoryApiCommand(command: MemoryApiCommandInput): string {
    const { apiBaseUrl, apiListenPort, spaBaseUrl, apiInvocation, iceRequests } = command;
    return `cd ../.. && CORS_ORIGINS=${toShellValue(createFullStackSpaCorsOrigins(spaBaseUrl))} PORT=${apiListenPort} ${
        createFullStackApiUrlEnvBlock(apiBaseUrl)
    } ${toFullStackApiProfileEnvBlock()} RALLAR_ICE_RATE_LIMIT_REQUESTS=${iceRequests} ${apiInvocation} run apps/api-v1/src/main.ts`;
}

function createPostgresApiCommand({ apiBaseUrl, apiListenPort, spaBaseUrl, apiInvocation }: ApiCommandInput): string {
    return `cd ../.. && ${REQUIRE_LAUNCHING_DATABASE_URL} && ${
        toReplicaLinkSettings(apiListenPort)
    } && ${toFullStackApiProfileEnvBlock()} RALLAR_SQL_BACKEND=postgres RALLAR_PGLITE_SCHEMA_INIT=disabled RALLAR_DB_PUBSUB=postgres CORS_ORIGINS=${
        toShellValue(createFullStackSpaCorsOrigins(spaBaseUrl))
    } PORT=${apiListenPort} ${createFullStackApiUrlEnvBlock(apiBaseUrl)} ${apiInvocation} run apps/api-v1/src/main.ts`;
}

function toReplicaLinkSettings(apiListenPort: number): string {
    return `replica_link_settings="$(bun run --no-env-file packages/shared-test/black-box-runner/managed-api/print-managed-replica-link-environment.mts ${REPLICA_LINK_DIRECTORY} ${apiListenPort})" && eval "$replica_link_settings"`;
}

function toFullStackApiInvocation(input: FullStackApiV1WebServerInput): string {
    const { timingCaptureDirectory: directory, appInboxPhaseTiming } = input;
    if (directory === undefined) {
        return 'bun --no-env-file';
    }
    if ((input.mode !== 'memory' && !input.requireFreshPostgres) || !path.isAbsolute(directory)) {
        throw new Error('Setup timing capture requires a fresh local API and an absolute recorder directory.');
    }
    const quotedDirectory = toShellValue(directory);
    const capturePool = input.mode === 'postgres' && input.environment.RALLAR_BLACK_BOX_SIGNALING_SCHEDULE;
    const recorder =
        `RALLAR_TIMING_LOGS=true RALLAR_APP_INBOX_PHASE_TIMING=${appInboxPhaseTiming} node --import tsx apps/rallar-black-box/scripts/run-full-stack-api-with-timing.ts ${quotedDirectory} -- bun --no-env-file`;
    return capturePool
        ? `RALLAR_BLACK_BOX_POOL_DIR=${quotedDirectory} ${recorder} --preload=./apps/rallar-black-box/scripts/postgres-observation/observe-postgres-pool.ts`
        : recorder;
}

function normalizeBaseUrl(value: string): string {
    return value.endsWith('/') ? value.slice(0, -1) : value;
}

function toWsBaseUrl(apiBaseUrl: string): string {
    const url = new URL(apiBaseUrl);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return normalizeBaseUrl(url.toString());
}

function isFullStackApiServerMode(
    value: string
): value is FullStackApiServerMode {
    return FULL_STACK_API_SERVER_MODES.some((mode) => mode === value);
}
