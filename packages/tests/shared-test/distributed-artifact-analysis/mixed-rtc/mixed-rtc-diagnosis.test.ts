import { expect, it } from 'vitest';

import { computeMixedRtcDiagnosis } from '../../../../shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-rtc-diagnosis.ts';

import {
    createControlRunSnapshot,
    createDistributedRunSnapshot,
    createQueuedCommandSnapshot,
    createResultEnvelope,
    toDistributedRunArtifactFiles
} from '../distributed-artifact-files-fixture.ts';

const runId = 'private-run';
const agentIds = ['private-a', 'private-b', 'private-c'];
const starts = agentIds.map((agentId) => ({
    agentId,
    phase: 'start' as const,
    queuedAtEpochMs: 1,
    commandId: `distributed-dist-private-run-start-${agentId}-rtc-absence-wait-recipe`
}));
const distributedRun = createDistributedRunSnapshot({
    agentIds,
    distributedRunId: 'dist-private-run',
    controlRunId: runId,
    state: 'failed',
    commandLinks: starts
});
const commands = starts.map((start, index) =>
    createQueuedCommandSnapshot({
        ...start,
        runId,
        command: { kind: 'recipe.run' },
        dispatchedAtEpochMs: 2,
        completedAtEpochMs: index === 2 ? undefined : 5
    })
);
const timing = { startedAtEpochMs: 3, endedAtEpochMs: 4, durationMs: 1 };
const send = {
    ...timing,
    commandId: 'rtc-absence-send-control',
    kind: 'rtc.send',
    ok: false,
    status: 'failed',
    error: { code: 'RALLAR_BB_RTC_NO_PEERS', message: 'RTC send resolved no target peers.' }
};
const results = starts.slice(0, 2).map((start, index) =>
    createResultEnvelope({
        ...start,
        runId,
        ...timing,
        kind: 'recipe.run',
        ok: false,
        value: {
            results: [{
                ...timing,
                commandId: 'rtc-absence-connect',
                kind: 'rtc.connect',
                ok: true,
                status: 'ok',
                value: { roomId: runId, clientId: 'private-client', sessionId: 'private-session', readiness: index === 0 ? undefined : { readyPeerIds: [] } }
            }, index === 0 ? send : { ...send, error: { code: 'private-other', message: 'private' } }]
        }
    })
);

function createExport(controlRun: ReturnType<typeof createControlRunSnapshot>) {
    return {
        artifactSchemaVersion: 1,
        generatedAtEpochMs: 6,
        distributedRunId: 'dist-private-run',
        files: toDistributedRunArtifactFiles({
            distributedRun,
            controlRun,
            files: {
                'metadata.json': '{}',
                'report.json': '{}',
                'target-resolution.json': 'null',
                'failures.json': '{"failures":[]}'
            }
        })
    };
}

it('separates dispatch, completion, nested send errors and absent observations without identifying participants', () => {
    const diagnosis = computeMixedRtcDiagnosis(createExport(createControlRunSnapshot({ runId, commands, results })));
    expect(diagnosis.right).toEqual({
        starts: { dispatched: 3, completed: 2, withResult: 2, missingResult: 1, ambiguousResult: 0 },
        sends: { failed: 2, noPeers: 1 },
        connectReadiness: { missing: 1, empty: 1, nonempty: 0 },
        streams: { events: false, results: false },
        snapshotEvents: 0
    });
    expect(JSON.stringify(diagnosis)).not.toContain('private');
});

it('does not count mismatched results, duplicate results or undelivered queued commands', () => {
    const diagnosis = computeMixedRtcDiagnosis(createExport(createControlRunSnapshot({
        runId,
        commands: [commands[0], commands[1], { ...commands[2], dispatchCount: 0, dispatchedAtEpochMs: undefined }],
        results: [results[0], results[0], { ...results[1], agentId: 'private-c' }]
    })));
    expect(diagnosis.right).toMatchObject({
        starts: { dispatched: 2, completed: 2, withResult: 0, missingResult: 1, ambiguousResult: 1 },
        sends: { failed: 0, noPeers: 0 }
    });
});

it('rejects malformed or unrelated exports without returning decoder text', () => {
    const bundle = createExport(createControlRunSnapshot({ runId, commands, results }));
    for (const invalid of [{ ...bundle, distributedRunId: 'private-other' }, { ...bundle, files: { ...bundle.files, 'control-run.json': 'private' } }]) {
        const diagnosis = computeMixedRtcDiagnosis(invalid);
        expect(diagnosis.left).toBeDefined();
        expect(JSON.stringify(diagnosis)).not.toContain('private');
    }
});

it('rejects a foreign command or result even if its command ID matches a local start', () => {
    const foreign = 'private-other';
    for (
        const controlRun of [
            createControlRunSnapshot({ runId, commands: [{ ...commands[0], envelope: { ...commands[0].envelope, runId: foreign } }] }),
            createControlRunSnapshot({ runId, commands, results: [{ ...results[0], runId: foreign }] })
        ]
    ) {
        expect(computeMixedRtcDiagnosis(createExport(controlRun)).left).toBeDefined();
    }
});
