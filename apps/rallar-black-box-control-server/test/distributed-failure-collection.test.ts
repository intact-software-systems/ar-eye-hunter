import { expect, test } from 'bun:test';
import assert from 'node:assert/strict';

import { toBarrierArrivedEvent } from '@shared-test/rallar-bb-test/barrier/control-barrier-protocol.ts';
import { toControlEventEnvelope } from '@shared-test/rallar-bb-test/control-protocol.ts';
import { createDefaultRallarBlackBoxTestRuntime } from '@shared-test/rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts';

import { createRallarBlackBoxControlService } from '../src/control-service.ts';
import {
    assertRight,
    registerFleetAgents,
    toCommandResultEnvelope,
    toControlServiceInput,
    toDistributedManifest
} from './support/control-service-test-fixtures.ts';
import { createDistributedRunArtifactBundle } from './support/create-distributed-run-artifact-bundle.ts';
import { takeAgentDispatchableCommands } from './support/take-agent-dispatchable-commands.ts';

function startFleet(now: () => number) {
    const service = createRallarBlackBoxControlService(toControlServiceInput({ now }));
    registerFleetAgents(service, 75);
    const manifest = toDistributedManifest({
        targetPolicy: { mode: 'all-online-group-members', expectedParticipantCount: 75 },
        metadata: { recommendedTerminalTimeoutSeconds: 61 }
    });
    assertRight(service.createDistributedRun(manifest));
    const staged = assertRight(service.stageDistributedRun('dist-1'));
    for (const agentId of staged.targetAgentIds) {
        const [command] = takeAgentDispatchableCommands(service, 'run-1', agentId);
        service.receiveClientEnvelope(toCommandResultEnvelope({ runId: 'run-1', agentId, command, ok: true }));
    }
    assertRight(service.startDistributedRun('dist-1'));
    const replies = staged.targetAgentIds.map((agentId, index) => {
        const [command] = takeAgentDispatchableCommands(service, 'run-1', agentId);
        return toCommandResultEnvelope({ runId: 'run-1', agentId, command, ok: index !== 0 });
    });
    service.receiveClientEnvelope(replies[0]);
    return { service, replies };
}

test('an early failure remains visible without terminating the fleet before every delayed final reaches export', () => {
    let now = 1_000;
    const { service, replies } = startFleet(() => now);
    expect(service.snapshotDistributedRun('dist-1')).toMatchObject({
        state: 'running',
        rollup: { summary: { failedParticipants: 1 } }
    });
    now += 59_999;
    for (const reply of replies.slice(1)) {
        service.receiveClientEnvelope(reply);
    }
    const bundle = createDistributedRunArtifactBundle(service, 'dist-1');
    assert(bundle);
    expect(JSON.parse(bundle.files['distributed-run.json'])).toMatchObject({
        state: 'failed',
        rollup: { summary: { failedParticipants: 1, passedParticipants: 74 } }
    });
    expect(JSON.parse(bundle.files['control-run.json']).results).toHaveLength(150);
    const report = service.snapshotFleetReport('dist-1');
    expect(report?.summary).toMatchObject({ passed: 74, failed: 1, missing: 0 });
    expect(report?.agents.map((agent) => agent.agentId).sort()).toEqual(replies.map((reply) => reply.agentId).sort());
});

test('the recipe budget bounds collection and names agents whose final never arrived without inventing results', () => {
    let now = 1_000;
    const { service, replies } = startFleet(() => now);
    for (const reply of replies.slice(1, -1)) {
        service.receiveClientEnvelope(reply);
    }
    now += 60_000;
    const snapshot = service.snapshotDistributedRun('dist-1');
    expect(snapshot).toMatchObject({ state: 'failed', rollup: { summary: { failedParticipants: 1, passedParticipants: 73 } } });
    expect(service.snapshotFleetReport('dist-1')?.agents.filter((agent) => agent.missing).map((agent) => agent.agentId)).toEqual(['agent-75']);
    expect(service.snapshotRun('run-1')?.results).toHaveLength(149);
});

test('explicit cancellation during collection still terminates immediately', () => {
    const { service } = startFleet(() => 1_000);
    expect(assertRight(service.cancelDistributedRun('dist-1', 'operator stopped test')).state).toBe('cancelled');
});

test('participants can observe a failed barrier while the fleet is still collecting results', () => {
    const { service } = startFleet(() => 1_000);
    const runtime = createDefaultRallarBlackBoxTestRuntime();
    runtime.recordEvent(toBarrierArrivedEvent({
        kind: 'barrier',
        commandId: 'connected',
        barrierId: 'connected',
        timeoutMs: 180_000
    }));
    const arrival = runtime.state().events.at(-1);
    assert(arrival);
    service.receiveClientEnvelope(toControlEventEnvelope(arrival, 'run-1', 'agent-02'));
    // Socket dispatch refreshes the run before delivering resolutions. Persistence itself stays passive.
    service.takeDispatchableCommandsForAgents('run-1', ['agent-02']);
    expect(service.takeBarrierResolutions('run-1', 'agent-02')).toMatchObject([{
        resolution: { outcome: 'failed', reason: 'participant-failed' }
    }]);
    const persisted = service.snapshotForPersistence();
    expect(persisted.distributedRuns).toMatchObject([{
        state: 'running',
        rollup: { state: 'running', summary: { failedParticipants: 1 } }
    }]);
    const restored = createRallarBlackBoxControlService(toControlServiceInput({ now: () => 61_000 }));
    restored.restoreSnapshot(persisted);
    expect(restored.snapshotFleetReport('dist-1')?.summary).toMatchObject({ failed: 1, missing: 74 });
});
