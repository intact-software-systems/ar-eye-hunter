import { initServerProcessShutdown } from '@shared-server/process/init-server-process-shutdown.ts';
import { createConsoleRallarTimingSink } from '@shared-server/rallar-system/observability/timing.ts';
import { createDefaultBackgroundTimers, createDefaultTimers } from '@shared/resilience/timers.ts';

import { requireBlackBoxControlServerConfiguration } from './configuration/control-server-configuration.ts';
import { ControlAgentSockets } from './control-agent-sockets.ts';
import { ControlArtifactRecorder } from './control-artifact-recorder.ts';
import { startControlDeadlineSweep } from './control-deadline-sweep.ts';
import { createRallarBlackBoxControlService } from './control-service.ts';
import { ControlSnapshotPersistence } from './control-snapshot-persistence.ts';
import { applyControlCorsHeaders, corsOriginsFromAllowedOrigins } from './cors.ts';
import { toDistributedRunRollup } from './distributed/distributed-run-evaluation.ts';
import { CONTROL_HTTP_IDLE_TIMEOUT_SECONDS } from './http/control-http-idle-timeout-seconds.ts';
import { createControlHttpResponses } from './http/control-http-responses.ts';
import { ControlHttpSecurity } from './http/control-http-security.ts';
import { createControlRequestBodyReader } from './http/control-request-body.ts';
import { createDefaultRetentionPlanTokenAdapter } from './retention-plan-token.ts';
import { routeControlHttpRequest } from './routes/control-http-router.ts';
import { createControlWebSocketHandlers, type ControlSocketData } from './routes/control-socket-route.ts';
import {
    ControlCompletedRunArchive,
    DEFAULT_CONTROL_RUN_COMPLETION_CONFIG
} from './run-completion/control-run-completion.ts';
import { startUnendedRunSweep } from './unended-runs/unended-run-sweep.ts';

const DEFAULT_PORT = 5180;

const security = requireBlackBoxControlServerConfiguration(process.env);
const port = Number(process.env['PORT'] ?? DEFAULT_PORT);
const corsOrigins = corsOriginsFromAllowedOrigins(security.allowedOrigins);
const timers = createDefaultTimers();
const timingSink = createConsoleRallarTimingSink();

const controlService = createRallarBlackBoxControlService({
    dependencies: {
        now: timers.nowMs,
        createCommandId: () => crypto.randomUUID(),
        createRunTokenId: () => crypto.randomUUID(),
        toDistributedRunRollup,
        timingSink
    },
    config: {
        redaction: undefined,
        allowedCommandKinds: security.allowedCommandKinds,
        commandRateLimitMax: security.commandRateLimitMax,
        commandRateLimitWindowMs: security.commandRateLimitWindowMs,
        runtimeRetentionBounds: security.runtimeRetentionBounds,
        runTokenSecret: security.operatorTokenSecret ?? createProcessRunTokenSecret()
    }
});
const artifactRecorder = new ControlArtifactRecorder({
    storageDir: security.storageDir,
    commandSnapshots: controlService,
    timers,
    config: security.artifactRecorder
});
const agentSockets = new ControlAgentSockets(controlService);
const snapshotPersistence = new ControlSnapshotPersistence({
    storageDir: security.storageDir,
    retentionMaxRuns: security.retentionMaxRuns,
    snapshotBounds: security.snapshotPersistenceBounds,
    flushIntervalMs: security.snapshotFlushIntervalMs,
    controlService,
    deleteRuns: (runIds) => {
        for (const runId of runIds) {
            agentSockets.closeRun(runId);
            artifactRecorder.deleteRun(runId);
        }
    },
    timers,
    timingSink
});
const completedRuns = new ControlCompletedRunArchive({
    storageDir: security.storageDir,
    controlService,
    persistence: snapshotPersistence,
    timers,
    timingSink,
    config: DEFAULT_CONTROL_RUN_COMPLETION_CONFIG
});
const routeDependencies = {
    controlService,
    security: new ControlHttpSecurity({ configuration: security, controlService }),
    requestBody: createControlRequestBodyReader(security.maxRequestBytes),
    responses: createControlHttpResponses(corsOrigins),
    agentSockets,
    artifactRecorder,
    completedRuns,
    persistence: snapshotPersistence,
    retentionPlanTokens: createDefaultRetentionPlanTokenAdapter(crypto.getRandomValues(new Uint8Array(32))),
    commandDestinations: security,
    retentionMaxRuns: security.retentionMaxRuns,
    runTokenTtlMs: security.runTokenTtlMs,
    now: timers.nowMs,
    build: security.build.right ?? null
};

const restoredSnapshot = await snapshotPersistence.restore();
if (restoredSnapshot.left !== undefined) {
    process.exit(1);
}
await completedRuns.restore();
const stopRunCompletion = completedRuns.start();
const stopDeadlineSweep = startControlDeadlineSweep({
    agentSockets,
    persistence: snapshotPersistence,
    timers,
    intervalMs: security.deadlineSweepIntervalMs
});
const stopUnendedRunSweep = startUnendedRunSweep({ persistence: snapshotPersistence, timers });

const server = Bun.serve<ControlSocketData>({
    port,
    hostname: security.hostname,
    // An unexpected error is answered without its source and stack.
    development: false,
    idleTimeout: CONTROL_HTTP_IDLE_TIMEOUT_SECONDS,
    websocket: createControlWebSocketHandlers(routeDependencies),
    async fetch(request, server) {
        const response = await routeControlHttpRequest(request, routeDependencies, server);
        return response === undefined ? undefined : applyControlCorsHeaders(request, response, corsOrigins);
    }
});

console.log(`Rallar black-box control server listening on http://localhost:${port}`);
console.log(`Agent WebSocket endpoint: ws://localhost:${port}/control`);
initServerProcessShutdown({
    process,
    signals: ['SIGTERM', 'SIGINT'],
    stop: stopControlServer,
    log: console,
    timers: createDefaultBackgroundTimers(),
    deadlineMs: security.shutdownDeadlineMs
});

/** Without a configured secret, as in local development, run tokens last until this process ends. */
function createProcessRunTokenSecret(): string {
    return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex');
}

/** Control state lives in memory until the flush, so sockets are cut first and the flush sees every last change. */
async function stopControlServer(): Promise<void> {
    await server.stop(true);
    stopDeadlineSweep();
    stopUnendedRunSweep();
    stopRunCompletion();
    await completedRuns.stop();
    await Promise.all([snapshotPersistence.stop(), artifactRecorder.stop()]);
}
