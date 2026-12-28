import {
    assertBlackBoxControlProductionEnv,
    isBlackBoxControlProductionHardeningEnabled
} from '@shared-server/http/black-box-control-production-env.ts';
import { DEFAULT_SERVER_SHUTDOWN_DEADLINE_MS } from '@shared-server/process/default-server-shutdown-deadline-ms.ts';
import { RALLAR_BLACK_BOX_CONTROL_MAX_FRAME_BYTES } from '@shared-test/rallar-bb-test/control-protocol.ts';
import type { ControlRunSnapshotBounds } from '@shared-test/rallar-bb-test/control-snapshots.ts';
import type { PlatformBuild } from '@shared/api/api-config.ts';
import { decodePlatformBuildEnvironment } from '@shared/api/platform-build/decode-platform-build-environment.ts';
import type { Either } from '@shared/resilience/Either.ts';

import {
    DEFAULT_CONTROL_ARTIFACT_RECORDER_CONFIG,
    type ControlArtifactRecorderConfig
} from '../control-artifact-recorder.ts';

export type BlackBoxControlEnvironment = Readonly<Record<string, string | undefined>>;

export interface BlackBoxControlServerConfiguration {
    /** The bind address. */
    readonly hostname: string;
    /** The build the process was started from, null without one; left holds what is wrong with the one stated. */
    readonly build: Either<readonly string[], PlatformBuild | null>;
    readonly artifactRecorder: ControlArtifactRecorderConfig;
    readonly allowedOrigins: readonly string[];
    readonly requireTls: boolean;
    readonly requireRunToken: boolean;
    readonly requireReadToken: boolean;
    /** Absent when no shared admin token is configured; with no operator secret either, admin routes are open. */
    readonly adminToken?: string;
    /** Also signs the run tokens. Absent when operator tokens are not accepted. */
    readonly operatorTokenSecret?: string;
    readonly runTokenTtlMs: number;
    readonly maxRequestBytes: number;
    /** Absent when every command kind is allowed. */
    readonly allowedCommandKinds?: readonly string[];
    readonly commandRateLimitMax: number;
    readonly commandRateLimitWindowMs: number;
    readonly httpAllowedHosts: readonly string[];
    readonly httpAllowedOrigins: readonly string[];
    readonly wsAllowedHosts: readonly string[];
    readonly wsAllowedOrigins: readonly string[];
    /** Absent when the server keeps no snapshot or artifact files. */
    readonly storageDir?: string;
    readonly retentionMaxRuns: number;
    /** The least time between two snapshot writes. */
    readonly snapshotFlushIntervalMs: number;
    /** The cadence on which reload deadlines, cleanup refusals, barrier timeouts and rollups are judged. */
    readonly deadlineSweepIntervalMs: number;
    readonly snapshotPersistenceBounds: ControlRunSnapshotBounds;
    readonly runtimeRetentionBounds: ControlRunSnapshotBounds;
    /** The bound on the whole graceful stop after SIGTERM or SIGINT. */
    readonly shutdownDeadlineMs: number;
}

/** Every interface, as local dev, CI and containers need; the hosted unit names the address Caddy reaches. */
const DEFAULT_HOSTNAME = '0.0.0.0';

type SnapshotBoundsPrefix = 'SNAPSHOT_PERSIST' | 'RUNTIME_RETAIN';

const DEFAULT_SNAPSHOT_PERSISTENCE_BOUNDS: Required<ControlRunSnapshotBounds> = {
    commands: 500,
    results: 500,
    events: 1_000,
    stats: 200,
    reports: 100,
    heartbeats: 100
};
const DEFAULT_RUNTIME_RETENTION_BOUNDS: Required<ControlRunSnapshotBounds> = {
    commands: 1_000,
    results: 1_000,
    // The ALM observation's ALM_OBSERVATION_CONTROL_SERVER_RETAINED_EVENTS reads a run at this bound as trimmed.
    events: 2_000,
    stats: 500,
    reports: 20,
    heartbeats: 500
};
/** A 50-agent snapshot serializes to about 33 MB in 100–300 ms; one write per two seconds keeps that under a tenth of the loop. */
const DEFAULT_SNAPSHOT_FLUSH_INTERVAL_MS = 2_000;
/** Well inside the agents' 10 s barrier-resolution grace, so a timed-out barrier is judged before an agent gives up. */
const DEFAULT_DEADLINE_SWEEP_INTERVAL_MS = 1_000;
/** The runs a hosted controller deploys with (`RALLAR_BLACK_BOX_RETENTION_MAX_RUNS`); `0` keeps every run. */
const DEFAULT_RETENTION_MAX_RUNS = 5;
const UNBOUNDED_SNAPSHOT_LIMITS = new Set(['all', 'unbounded', 'none']);
const TRUE_FLAGS = new Set(['1', 'true', 'yes', 'on']);

export function readBlackBoxControlServerConfiguration(
    environment: BlackBoxControlEnvironment
): BlackBoxControlServerConfiguration {
    const allowedCommandKinds = readEnvironmentList(environment, 'RALLAR_BLACK_BOX_ALLOWED_COMMANDS');
    const storageDir = readEnvironmentString(environment, 'RALLAR_BLACK_BOX_STORAGE_DIR');
    const isolatedSignaling = storageDir && readEnvironmentString(environment, 'RALLAR_BLACK_BOX_SIGNALING_SCHEDULE') &&
        readEnvironmentBoolean(environment, 'RALLAR_BLACK_BOX_REQUIRE_FRESH_POSTGRES_API') &&
        !isBlackBoxControlProductionHardeningEnabled(environment);
    return {
        ...readAccessConfiguration(environment),
        hostname: readEnvironmentString(environment, 'RALLAR_HTTP_HOSTNAME') ?? DEFAULT_HOSTNAME,
        build: decodePlatformBuildEnvironment(environment),
        // The coordinated 75-agent native trace exceeded the 160 MiB queue by 105 MiB before a flush.
        artifactRecorder: isolatedSignaling
            ? { ...DEFAULT_CONTROL_ARTIFACT_RECORDER_CONFIG, maxPendingBytes: 512 * 1024 * 1024 }
            : DEFAULT_CONTROL_ARTIFACT_RECORDER_CONFIG,
        maxRequestBytes: readEnvironmentNumber(
            environment,
            'RALLAR_BLACK_BOX_MAX_REQUEST_BYTES',
            RALLAR_BLACK_BOX_CONTROL_MAX_FRAME_BYTES
        ),
        allowedCommandKinds: allowedCommandKinds.length > 0 ? allowedCommandKinds : undefined,
        commandRateLimitMax: readEnvironmentNumber(environment, 'RALLAR_BLACK_BOX_COMMAND_RATE_LIMIT_MAX', 120),
        commandRateLimitWindowMs: readEnvironmentNumber(
            environment,
            'RALLAR_BLACK_BOX_COMMAND_RATE_LIMIT_WINDOW_MS',
            60_000
        ),
        httpAllowedHosts: readEnvironmentList(environment, 'RALLAR_BLACK_BOX_HTTP_ALLOWED_HOSTS'),
        httpAllowedOrigins: readEnvironmentList(environment, 'RALLAR_BLACK_BOX_HTTP_ALLOWED_ORIGINS'),
        wsAllowedHosts: readEnvironmentList(environment, 'RALLAR_BLACK_BOX_WS_ALLOWED_HOSTS'),
        wsAllowedOrigins: readEnvironmentList(environment, 'RALLAR_BLACK_BOX_WS_ALLOWED_ORIGINS'),
        storageDir,
        retentionMaxRuns: readEnvironmentNumber(
            environment,
            'RALLAR_BLACK_BOX_RETENTION_MAX_RUNS',
            DEFAULT_RETENTION_MAX_RUNS
        ),
        snapshotFlushIntervalMs: readEnvironmentNumber(
            environment,
            'RALLAR_BLACK_BOX_SNAPSHOT_FLUSH_INTERVAL_MS',
            DEFAULT_SNAPSHOT_FLUSH_INTERVAL_MS
        ),
        deadlineSweepIntervalMs: readEnvironmentNumber(
            environment,
            'RALLAR_BLACK_BOX_DEADLINE_SWEEP_INTERVAL_MS',
            DEFAULT_DEADLINE_SWEEP_INTERVAL_MS
        ),
        snapshotPersistenceBounds: readSnapshotBounds(
            environment,
            'SNAPSHOT_PERSIST',
            DEFAULT_SNAPSHOT_PERSISTENCE_BOUNDS
        ),
        runtimeRetentionBounds: readSnapshotBounds(environment, 'RUNTIME_RETAIN', DEFAULT_RUNTIME_RETENTION_BOUNDS),
        shutdownDeadlineMs: readEnvironmentNumber(
            environment,
            'RALLAR_SHUTDOWN_DEADLINE_MS',
            DEFAULT_SERVER_SHUTDOWN_DEADLINE_MS
        )
    };
}

export function validateBlackBoxControlServerConfiguration(
    configuration: BlackBoxControlServerConfiguration
): readonly string[] {
    return [
        ...(configuration.build.left ?? []),
        ...(configuration.maxRequestBytes < RALLAR_BLACK_BOX_CONTROL_MAX_FRAME_BYTES
            ? [
                `RALLAR_BLACK_BOX_MAX_REQUEST_BYTES must be at least ${RALLAR_BLACK_BOX_CONTROL_MAX_FRAME_BYTES}, the frame limit agents send to; got ${configuration.maxRequestBytes}.`
            ]
            : []),
        ...(configuration.requireRunToken && configuration.operatorTokenSecret === undefined
            ? ['RALLAR_BLACK_BOX_REQUIRE_RUN_TOKEN needs RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET, which signs the run tokens.']
            : []),
        ...(configuration.snapshotFlushIntervalMs < 1
            ? [`RALLAR_BLACK_BOX_SNAPSHOT_FLUSH_INTERVAL_MS must be at least 1; got ${configuration.snapshotFlushIntervalMs}.`]
            : []),
        ...(configuration.deadlineSweepIntervalMs < 1
            ? [`RALLAR_BLACK_BOX_DEADLINE_SWEEP_INTERVAL_MS must be at least 1; got ${configuration.deadlineSweepIntervalMs}.`]
            : [])
    ];
}

/** The configuration a start needs. Throws with every reason the server refuses to start with this environment. */
export function requireBlackBoxControlServerConfiguration(
    environment: BlackBoxControlEnvironment
): BlackBoxControlServerConfiguration {
    assertBlackBoxControlProductionEnv(environment);
    const configuration = readBlackBoxControlServerConfiguration(environment);
    const issues = validateBlackBoxControlServerConfiguration(configuration);
    if (issues.length > 0) {
        throw new Error(`Invalid black-box control server configuration: ${issues.join(' ')}`);
    }
    return configuration;
}

function readAccessConfiguration(
    environment: BlackBoxControlEnvironment
): Pick<
    BlackBoxControlServerConfiguration,
    | 'adminToken'
    | 'allowedOrigins'
    | 'operatorTokenSecret'
    | 'requireReadToken'
    | 'requireRunToken'
    | 'requireTls'
    | 'runTokenTtlMs'
> {
    return {
        allowedOrigins: readEnvironmentList(environment, 'RALLAR_BLACK_BOX_ALLOWED_ORIGINS'),
        requireTls: readEnvironmentBoolean(environment, 'RALLAR_BLACK_BOX_REQUIRE_TLS'),
        requireRunToken: readEnvironmentBoolean(environment, 'RALLAR_BLACK_BOX_REQUIRE_RUN_TOKEN'),
        requireReadToken: readEnvironmentBoolean(environment, 'RALLAR_BLACK_BOX_REQUIRE_READ_TOKEN'),
        adminToken: readEnvironmentString(environment, 'RALLAR_BLACK_BOX_ADMIN_TOKEN'),
        operatorTokenSecret: readEnvironmentString(environment, 'RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET'),
        runTokenTtlMs: readEnvironmentNumber(environment, 'RALLAR_BLACK_BOX_RUN_TOKEN_TTL_MS', 15 * 60_000)
    };
}

function readSnapshotBounds(
    environment: BlackBoxControlEnvironment,
    prefix: SnapshotBoundsPrefix,
    defaults: Required<ControlRunSnapshotBounds>
): ControlRunSnapshotBounds {
    return {
        commands: readEnvironmentSnapshotLimit(environment, `RALLAR_BLACK_BOX_${prefix}_COMMANDS`, defaults.commands),
        results: readEnvironmentSnapshotLimit(environment, `RALLAR_BLACK_BOX_${prefix}_RESULTS`, defaults.results),
        events: readEnvironmentSnapshotLimit(environment, `RALLAR_BLACK_BOX_${prefix}_EVENTS`, defaults.events),
        stats: readEnvironmentSnapshotLimit(environment, `RALLAR_BLACK_BOX_${prefix}_STATS`, defaults.stats),
        reports: readEnvironmentSnapshotLimit(environment, `RALLAR_BLACK_BOX_${prefix}_REPORTS`, defaults.reports),
        heartbeats: readEnvironmentSnapshotLimit(
            environment,
            `RALLAR_BLACK_BOX_${prefix}_HEARTBEATS`,
            defaults.heartbeats
        )
    };
}

function readEnvironmentString(environment: BlackBoxControlEnvironment, key: string): string | undefined {
    const value = environment[key]?.trim();
    return value ? value : undefined;
}

function readEnvironmentList(environment: BlackBoxControlEnvironment, key: string): string[] {
    return (environment[key] ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter((value) => value.length > 0);
}

function readEnvironmentNumber(environment: BlackBoxControlEnvironment, key: string, fallback: number): number {
    const parsed = Number.parseInt(environment[key] ?? '', 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function readEnvironmentBoolean(environment: BlackBoxControlEnvironment, key: string): boolean {
    return TRUE_FLAGS.has((environment[key] ?? '').trim().toLowerCase());
}

function readEnvironmentSnapshotLimit(
    environment: BlackBoxControlEnvironment,
    key: string,
    fallback: number
): number | undefined {
    const normalized = (environment[key] ?? '').trim().toLowerCase();
    if (!normalized) {
        return fallback;
    }
    if (UNBOUNDED_SNAPSHOT_LIMITS.has(normalized)) {
        return undefined;
    }
    const parsed = Number.parseInt(normalized, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}
