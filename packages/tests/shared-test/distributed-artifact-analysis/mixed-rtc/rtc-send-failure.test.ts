import { expect, it } from 'vitest';

import type { RallarBlackBoxTestError } from '../../../../shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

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

function createRecipeChildren(sendError: RallarBlackBoxTestError) {
    const success = { startedAtEpochMs: 2, endedAtEpochMs: 3, durationMs: 1, ok: true, status: 'ok' };
    return [
        { ...success, commandId: 'rtc-absence-ensure-group', kind: 'http.request' },
        { ...success, commandId: 'rtc-absence-ensure-member', kind: 'http.request' },
        { ...success, commandId: 'rtc-absence-connect', kind: 'rtc.connect' },
        {
            ...success,
            commandId: 'mixed-settle',
            kind: 'loop',
            value: { commandId: 'mixed-settle', iterations: 0, childResultCount: 0, passed: 0, failed: 0, cancelled: false, results: [] }
        },
        { commandId, kind: 'rtc.send', ok: false, status: 'failed', startedAtEpochMs: 4, endedAtEpochMs: 5, durationMs: 1, error: sendError }
    ];
}

function computeNestedSendAnalysis(sendError: RallarBlackBoxTestError) {
    const identity = { runId: 'run', agentId: 'sender', commandId: 'distributed-dist-run-start-sender-rtc-absence-wait-recipe' };
    const recipeId = 'rtc-absence-wait-recipe';
    const start = { phase: 'start' as const, agentId: 'sender', commandId: identity.commandId, recipeId, queuedAtEpochMs: 1 };
    const result = createResultEnvelope({
        ...identity,
        kind: 'recipe.run',
        ok: false,
        startedAtEpochMs: 2,
        durationMs: 5,
        error: { code: 'RALLAR_BLACK_BOX_RECIPE_FAILED', message: 'Recipe failed.' },
        value: { recipeId, results: createRecipeChildren(sendError) }
    });
    const artifacts = toDistributedRunArtifactFiles({
        distributedRun: createDistributedRunSnapshot({
            distributedRunId: 'dist-run',
            controlRunId: 'run',
            agentIds: ['sender'],
            state: 'failed',
            commandLinks: [start],
            completedAtEpochMs: 8
        }),
        controlRun: createControlRunSnapshot({
            runId: 'run',
            commands: [createQueuedCommandSnapshot({ ...identity, queuedAtEpochMs: 1, command: { kind: 'recipe.run' } })],
            results: [result]
        })
    });
    return computeFailedDistributedRunAnalysis(artifacts, 123);
}

it('retains the structured RTC failure of a nested send after the settling loop', () => {
    const analysis = computeNestedSendAnalysis(error);
    expect(analysis.failure).toMatchObject({
        category: 'command',
        commandId,
        title: 'RTC send resolved no peers',
        minimalFixArea: 'RTC/TURN',
        evidenceFile: 'control-run.json'
    });
    expect(analysis.spa?.report.firstFailure).toMatchObject({
        commandId,
        code: 'RALLAR_BB_RTC_NO_PEERS',
        message: 'RALLAR_BB_RTC_NO_PEERS: RTC send resolved no target peers.'
    });
});

it('keeps a generic command failure when only the message mentions the no-peers code', () => {
    const analysis = computeNestedSendAnalysis({ code: 'RTC_OTHER', message: 'RALLAR_BB_RTC_NO_PEERS' });
    expect(analysis.spa?.report.firstFailure?.code).toBe('RTC_OTHER');
    expect(analysis.failure.title).toBe('Distributed command failed');
});
