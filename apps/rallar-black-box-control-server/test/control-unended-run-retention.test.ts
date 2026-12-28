import { expect, test } from 'bun:test';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { RALLAR_BLACK_BOX_CONTROL_PROTOCOL_VERSION, type ControlClientEnvelope } from '@shared-test/rallar-bb-test/control-protocol.ts';

import { createManualTimers, type ManualTimers } from '../../../packages/tests/shared/resilience/manual-timers.ts';
import { ControlArtifactRecorder, DEFAULT_CONTROL_ARTIFACT_RECORDER_CONFIG } from '../src/control-artifact-recorder.ts';
import { createRallarBlackBoxControlService, type RallarBlackBoxControlService } from '../src/control-service.ts';
import { ControlSnapshotPersistence } from '../src/control-snapshot-persistence.ts';
import { startUnendedRunSweep } from '../src/unended-runs/unended-run-sweep.ts';
import {
    assertRight,
    toControlServiceInput,
    toDistributedManifest,
    toHeartbeatEnvelope,
    toRegisterEnvelope
} from './support/control-service-test-fixtures.ts';

const START_EPOCH_MS = 1_000_000;
const LIMIT_MS = 7 * 24 * 60 * 60_000;
const MINUTE_MS = 60_000;
const MAX_RUNS = 5;

interface ControlServerFixtureInput {
    readonly storageDir: string;
    readonly timers: ManualTimers;
    readonly retentionMaxRuns: number;
}

interface ControlServerFixture {
    readonly service: RallarBlackBoxControlService;
    readonly recorder: ControlArtifactRecorder;
    readonly persist: () => void;
    readonly stop: () => Promise<void>;
}

function createService(timers: ManualTimers): RallarBlackBoxControlService {
    return createRallarBlackBoxControlService(toControlServiceInput({ now: () => timers.nowMs() }));
}

/** The parts of a control server that keep and remove runs, wired as `main.ts` wires them. */
async function startServer({ storageDir, timers, retentionMaxRuns }: ControlServerFixtureInput): Promise<ControlServerFixture> {
    const service = createService(timers);
    const recorder = new ControlArtifactRecorder({
        storageDir,
        commandSnapshots: service,
        timers,
        config: DEFAULT_CONTROL_ARTIFACT_RECORDER_CONFIG
    });
    const persistence = new ControlSnapshotPersistence({
        storageDir,
        retentionMaxRuns,
        snapshotBounds: {},
        flushIntervalMs: 500,
        controlService: service,
        deleteRuns: (runIds) => runIds.forEach((runId) => recorder.deleteRun(runId)),
        timers,
        timingSink: undefined
    });
    assertRight(await persistence.restore());
    const stopSweep = startUnendedRunSweep({ persistence, timers });
    return {
        service,
        recorder,
        persist: () => persistence.persist(),
        stop: async () => {
            stopSweep();
            await persistence.stop();
            await recorder.stop();
        }
    };
}

async function withStorageDir(run: (storageDir: string) => Promise<void>): Promise<void> {
    const storageDir = await mkdtemp(join(tmpdir(), 'rallar-control-unended-'));
    try {
        await run(storageDir);
    }
    finally {
        await rm(storageDir, { recursive: true, force: true });
    }
}

async function readStoredRunIds(storageDir: string): Promise<readonly string[]> {
    const file = JSON.parse(await readFile(`${storageDir}/control-snapshot.json`, 'utf8'));
    return file.snapshot.runs.map((run: { readonly runId: string; }) => run.runId);
}

function toDiagnosticEnvelope(runId: string, atEpochMs: number): ControlClientEnvelope {
    return {
        kind: 'diagnostic',
        protocolVersion: RALLAR_BLACK_BOX_CONTROL_PROTOCOL_VERSION,
        runId,
        agentId: 'agent-1',
        eventId: `${runId}-event`,
        atEpochMs,
        payload: { topic: 'test.sign-of-life' }
    };
}

function readRunIds(service: RallarBlackBoxControlService): readonly string[] {
    return service.snapshot().runs.map((run) => run.runId);
}

function joinRun(service: RallarBlackBoxControlService, runId: string): void {
    service.receiveClientEnvelope(toRegisterEnvelope({ runId, agentId: 'agent-1' }));
}

test('a run that never ended goes 7 days after its last sign of life, not after its creation', async () => {
    const timers = createManualTimers(START_EPOCH_MS);
    const service = createService(timers);
    joinRun(service, 'run-1');
    await timers.advance(LIMIT_MS);
    service.markAgentDisconnected('run-1', 'agent-1');

    await timers.advance(LIMIT_MS - 1);
    expect(service.removeUnendedRuns()).toEqual([]);

    await timers.advance(1);
    expect(service.removeUnendedRuns()).toEqual(['run-1']);
    expect(readRunIds(service)).toEqual([]);
});

test('a run with a connected browser stays, however long it has been silent', async () => {
    const timers = createManualTimers(START_EPOCH_MS);
    const service = createService(timers);
    joinRun(service, 'run-1');

    await timers.advance(LIMIT_MS * 3);

    expect(service.removeUnendedRuns()).toEqual([]);
});

test('a browser that comes back at the limit keeps the run, and the 7 days begin anew', async () => {
    const timers = createManualTimers(START_EPOCH_MS);
    const service = createService(timers);
    joinRun(service, 'run-1');
    service.markAgentDisconnected('run-1', 'agent-1');
    await timers.advance(LIMIT_MS);

    joinRun(service, 'run-1');
    expect(service.removeUnendedRuns()).toEqual([]);

    service.receiveClientEnvelope(toHeartbeatEnvelope({ runId: 'run-1', agentId: 'agent-1', atEpochMs: timers.nowMs() }));
    service.markAgentDisconnected('run-1', 'agent-1');
    await timers.advance(LIMIT_MS - 1);
    expect(service.removeUnendedRuns()).toEqual([]);
});

test('an old run stays for a distributed run that was created on it since, and for a run token', async () => {
    const timers = createManualTimers(START_EPOCH_MS);
    const service = createService(timers);
    for (const runId of ['run-planned', 'run-token', 'run-left']) {
        joinRun(service, runId);
        service.markAgentDisconnected(runId, 'agent-1');
    }
    await timers.advance(LIMIT_MS);
    assertRight(service.createDistributedRun(toDistributedManifest({
        distributedRunId: 'dist-1',
        controlRunId: 'run-planned',
        targetPolicy: { mode: 'all-online-group-members' }
    })));
    service.issueRunToken({ runId: 'run-token', agentId: 'agent-2', ttlMs: MINUTE_MS });

    expect(service.removeUnendedRuns()).toEqual(['run-left']);

    await timers.advance(LIMIT_MS);
    expect(service.removeUnendedRuns()).toEqual(['run-planned', 'run-token']);
    expect(service.snapshotDistributedRun('dist-1')).toEqual(undefined);
});

test('a run stays while one of its browsers is connected and another has left', async () => {
    const timers = createManualTimers(START_EPOCH_MS);
    const service = createService(timers);
    joinRun(service, 'run-1');
    service.receiveClientEnvelope(toRegisterEnvelope({ runId: 'run-1', agentId: 'agent-2' }));
    service.markAgentDisconnected('run-1', 'agent-1');
    await timers.advance(LIMIT_MS);

    expect(service.removeUnendedRuns()).toEqual([]);
});

test('a run that nobody ever joined goes too', async () => {
    const timers = createManualTimers(START_EPOCH_MS);
    const service = createService(timers);
    assertRight(service.createDistributedRun(toDistributedManifest({ distributedRunId: 'dist-1', controlRunId: 'run-1' })));
    await timers.advance(LIMIT_MS);

    expect(service.removeUnendedRuns()).toEqual(['run-1']);
});

test('a run that has ended is not removed by its age', async () => {
    const timers = createManualTimers(START_EPOCH_MS);
    const service = createService(timers);
    joinRun(service, 'run-1');
    assertRight(service.createDistributedRun(toDistributedManifest({ distributedRunId: 'dist-1', controlRunId: 'run-1' })));
    assertRight(service.cancelDistributedRun('dist-1', 'No longer needed.'));
    service.markAgentDisconnected('run-1', 'agent-1');
    await timers.advance(LIMIT_MS);

    expect(service.removeUnendedRuns()).toEqual([]);
});

test('the latest change of several distributed runs counts, and the start of one that was cancelled does not', async () => {
    const timers = createManualTimers(START_EPOCH_MS);
    const service = createService(timers);
    const startDeadlineEpochMs = START_EPOCH_MS + LIMIT_MS * 50;
    const targetPolicy = { mode: 'all-online-group-members' } as const;
    assertRight(service.createDistributedRun(toDistributedManifest(
        { distributedRunId: 'dist-cancelled', controlRunId: 'run-1' },
        { startMode: 'scheduled', startDeadlineEpochMs }
    )));
    assertRight(service.createDistributedRun(toDistributedManifest({ distributedRunId: 'dist-changed', controlRunId: 'run-1', targetPolicy })));
    assertRight(service.createDistributedRun(toDistributedManifest({ distributedRunId: 'dist-silent', controlRunId: 'run-1', targetPolicy })));
    assertRight(service.cancelDistributedRun('dist-cancelled', 'No longer needed.'));
    await timers.advance(MINUTE_MS);
    service.startDistributedRun('dist-changed');

    await timers.advance(LIMIT_MS - 1);
    expect(service.removeUnendedRuns()).toEqual([]);

    await timers.advance(1);
    expect(service.removeUnendedRuns()).toEqual(['run-1']);
});

test('a run whose start is set for later stays until 7 days after that start', async () => {
    const timers = createManualTimers(START_EPOCH_MS);
    const service = createService(timers);
    const startDeadlineEpochMs = START_EPOCH_MS + LIMIT_MS * 2;
    assertRight(service.createDistributedRun(
        toDistributedManifest({ distributedRunId: 'dist-1', controlRunId: 'run-1' }, { startMode: 'scheduled', startDeadlineEpochMs })
    ));

    await timers.advanceTo(startDeadlineEpochMs + LIMIT_MS - 1);
    expect(service.removeUnendedRuns()).toEqual([]);

    await timers.advance(1);
    expect(service.removeUnendedRuns()).toEqual(['run-1']);
});

test.each([
    {
        sign: 'a new command',
        give: (service: RallarBlackBoxControlService) => {
            assertRight(service.enqueueCommand({ runId: 'run-1', agentId: 'agent-1', command: { kind: 'health' } }));
        }
    },
    {
        sign: 'a heartbeat',
        give: (service: RallarBlackBoxControlService, atEpochMs: number) => {
            service.receiveClientEnvelope(toHeartbeatEnvelope({ runId: 'run-1', agentId: 'agent-1', atEpochMs }));
        }
    },
    {
        sign: 'an event',
        give: (service: RallarBlackBoxControlService, atEpochMs: number) => {
            service.receiveClientEnvelope(toDiagnosticEnvelope('run-1', atEpochMs));
        }
    }
])('$sign is a sign of life', async ({ give }) => {
    const timers = createManualTimers(START_EPOCH_MS);
    const service = createService(timers);
    joinRun(service, 'run-1');
    service.markAgentDisconnected('run-1', 'agent-1');
    await timers.advance(LIMIT_MS - 1);
    give(service, timers.nowMs());
    await timers.advance(1);

    expect(service.removeUnendedRuns()).toEqual([]);
});

test('a start that finds nobody is a sign of life, so its failure can be read', async () => {
    const timers = createManualTimers(START_EPOCH_MS);
    const service = createService(timers);
    assertRight(service.createDistributedRun(toDistributedManifest({
        distributedRunId: 'dist-1',
        controlRunId: 'run-1',
        targetPolicy: { mode: 'all-online-group-members' }
    })));
    await timers.advance(LIMIT_MS);
    service.startDistributedRun('dist-1');

    expect(service.snapshotDistributedRun('dist-1')).toMatchObject({ state: 'failed', updatedAtEpochMs: timers.nowMs() });
});

test('a server that keeps every run keeps one that never ended too', async () => {
    await withStorageDir(async (storageDir) => {
        const timers = createManualTimers(START_EPOCH_MS);
        const server = await startServer({ storageDir, timers, retentionMaxRuns: 0 });
        joinRun(server.service, 'run-1');
        server.service.markAgentDisconnected('run-1', 'agent-1');
        await timers.advance(LIMIT_MS + MINUTE_MS);
        await server.stop();

        expect(readRunIds(server.service)).toEqual(['run-1']);
    });
});

test('a browser that comes back within a minute of a restart keeps its run, whatever else happens in that minute', async () => {
    await withStorageDir(async (storageDir) => {
        const timers = createManualTimers(START_EPOCH_MS);
        const first = await startServer({ storageDir, timers, retentionMaxRuns: MAX_RUNS });
        joinRun(first.service, 'run-silent');
        joinRun(first.service, 'run-other');
        first.persist();
        await first.stop();

        await timers.advance(LIMIT_MS);
        const second = await startServer({ storageDir, timers, retentionMaxRuns: MAX_RUNS });
        joinRun(second.service, 'run-other');
        second.persist();
        await timers.advance(MINUTE_MS / 2);
        joinRun(second.service, 'run-silent');
        await timers.advance(MINUTE_MS);
        await second.stop();

        expect(readRunIds(second.service)).toEqual(['run-silent', 'run-other']);
    });
});

test('an idle server removes the run with its stored files, also after a restart, and does not bring it back', async () => {
    await withStorageDir(async (storageDir) => {
        const timers = createManualTimers(START_EPOCH_MS);
        const first = await startServer({ storageDir, timers, retentionMaxRuns: MAX_RUNS });
        for (const runId of ['run-old', 'run-young']) {
            const envelope = toDiagnosticEnvelope(runId, timers.nowMs());
            first.service.receiveClientEnvelope(envelope);
            void first.recorder.record(envelope);
            first.service.markAgentDisconnected(runId, 'agent-1');
            await timers.advance(MINUTE_MS * 5);
        }
        first.persist();
        await first.stop();
        expect((await readdir(`${storageDir}/runs`)).sort()).toEqual(['run-old', 'run-young']);

        await timers.advanceTo(START_EPOCH_MS + LIMIT_MS - MINUTE_MS);
        const second = await startServer({ storageDir, timers, retentionMaxRuns: MAX_RUNS });
        expect(readRunIds(second.service)).toEqual(['run-old', 'run-young']);

        // Nothing reaches the server from here on.
        await timers.advance(MINUTE_MS * 2);
        expect(readRunIds(second.service)).toEqual(['run-young']);
        await second.stop();
        expect(await readStoredRunIds(storageDir)).toEqual(['run-young']);
        expect(await readdir(`${storageDir}/runs`)).toEqual(['run-young']);
    });
});
