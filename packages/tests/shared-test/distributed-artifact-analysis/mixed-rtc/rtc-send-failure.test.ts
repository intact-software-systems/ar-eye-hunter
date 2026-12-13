import { expect, it } from 'vitest';

import {
    computeFailedDistributedRunAnalysis,
    createControlRunSnapshot,
    createDistributedRunSnapshot,
    createQueuedCommandSnapshot,
    createResultEnvelope,
    toDistributedRunArtifactFiles
} from '../distributed-artifact-files-fixture.ts';

const commandId = 'rtc-absence-send-control';
const error = { code: 'RALLAR_BB_RTC_NO_PEERS', message: 'RTC send resolved no target peers.' };

const files = toDistributedRunArtifactFiles({
    distributedRun: createDistributedRunSnapshot({
        distributedRunId: 'dist-run',
        controlRunId: 'run',
        agentIds: ['sender'],
        state: 'failed',
        failures: [{ kind: 'participant', key: 'sender', state: 'failed', error }]
    }),
    controlRun: createControlRunSnapshot({ runId: 'run' })
});

it.each(
    [
        ['distributed-run.json', files],
        ['results.jsonl', { ...files, 'results.jsonl': JSON.stringify({ commandId, ok: false, error }) }],
        ['failures.json', {
            'distributed-run.json': JSON.stringify(createDistributedRunSnapshot({
                distributedRunId: 'dist-run',
                controlRunId: 'run',
                agentIds: ['sender'],
                state: 'failed'
            })),
            'failures.json': JSON.stringify({ failures: [{ commandId, error }] })
        }]
    ] as const
)('explains a send with no resolved RTC peers in %s', (evidenceFile, artifacts) => {
    const { failure } = computeFailedDistributedRunAnalysis(artifacts, 123);
    expect(failure).toMatchObject({ category: 'command', title: 'RTC send resolved no peers', minimalFixArea: 'RTC/TURN', evidenceFile });
    expect(failure.nextAction).toMatch(/room.*lane.*ready peers/i);
});

it('keeps actual distributed targeting errors distinct', () => {
    const distributedRun = createDistributedRunSnapshot({
        distributedRunId: 'dist-run',
        controlRunId: 'run',
        agentIds: ['offline'],
        state: 'failed'
    });
    const targeting = { code: 'RALLAR_BB_DISTRIBUTED_NO_TARGET_AGENTS', message: 'No target agents resolved.' };
    const { failure } = computeFailedDistributedRunAnalysis({
        ...files,
        'distributed-run.json': JSON.stringify({ ...distributedRun, error: targeting })
    }, 123);
    expect(failure).toMatchObject({ category: 'targeting', title: 'No target agents resolved' });
});

it('links a send command failure to retained control evidence when the streams are absent', () => {
    const identity = { runId: 'run', agentId: 'sender', commandId };
    const start = { phase: 'start' as const, agentId: 'sender', commandId, queuedAtEpochMs: 1 };
    const artifacts = toDistributedRunArtifactFiles({
        distributedRun: createDistributedRunSnapshot({
            distributedRunId: 'dist-run',
            controlRunId: 'run',
            agentIds: ['sender'],
            state: 'failed',
            commandLinks: [start]
        }),
        controlRun: createControlRunSnapshot({
            runId: 'run',
            commands: [createQueuedCommandSnapshot({ ...identity, queuedAtEpochMs: 1, command: { kind: 'rtc.send', transport: 'realtime' } })],
            results: [createResultEnvelope({ ...identity, kind: 'rtc.send', ok: false, startedAtEpochMs: 2, durationMs: 1, error })]
        })
    });
    expect(computeFailedDistributedRunAnalysis(artifacts, 123).failure).toMatchObject({
        category: 'command',
        commandId,
        title: 'RTC send resolved no peers',
        evidenceFile: 'control-run.json'
    });
});
