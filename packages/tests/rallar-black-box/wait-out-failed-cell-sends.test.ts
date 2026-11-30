import { describe, expect, it } from 'vitest';

import type { ControlResultEnvelope } from '@shared-test/rallar-bb-test/control-protocol.ts';
import type { ControlRunSnapshot } from '@shared-test/rallar-bb-test/control-snapshots.ts';
import type { RallarBlackBoxTestRecipe } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

import {
    waitOutFailedCellSends,
    type WaitOutFailedCellSendsPorts
} from '../../../tests/playwright/rallar-black-box/wait-out-failed-cell-sends.ts';

const LIFETIME_MS = 114_000;
const SENT_AT_EPOCH_MS = 1_000_000;
const NOW_EPOCH_MS = SENT_AT_EPOCH_MS + 60_000;

const origin: RallarBlackBoxTestRecipe = {
    schemaVersion: 1,
    recipeId: 'relayed-gap-renewal-sender',
    commands: [
        { kind: 'messages.send', commandId: 'send-3', carrier: 'rtc', typeId: 't', payload: {}, timeoutMs: 10_000, ttlMs: LIFETIME_MS },
        { kind: 'wait', commandId: 'observe-acknowledged-2', match: { topic: 'alm' }, timeoutMs: 30_000 }
    ]
};

/** The sender's root recorded its third send and then failed at the read of its held send's handle. */
const failedRoot: ControlResultEnvelope = {
    kind: 'result',
    protocolVersion: 1,
    runId: 'run',
    agentId: 'sender-agent',
    commandId: 'relayed-gap-renewal-sender-run',
    ok: false,
    result: {
        commandId: 'relayed-gap-renewal-sender-run',
        kind: 'recipe.run',
        status: 'failed',
        ok: false,
        startedAtEpochMs: SENT_AT_EPOCH_MS - 5_000,
        endedAtEpochMs: NOW_EPOCH_MS,
        durationMs: 65_000,
        value: {
            recipeId: origin.recipeId,
            results: [
                toResult('send-3', 'messages.send', SENT_AT_EPOCH_MS),
                { ...toResult('observe-acknowledged-2', 'wait', NOW_EPOCH_MS), status: 'failed', ok: false }
            ]
        }
    }
};

function toResult(commandId: string, kind: 'messages.send' | 'wait', endedAtEpochMs: number) {
    return { commandId, kind, status: 'ok', ok: true, startedAtEpochMs: endedAtEpochMs - 10, endedAtEpochMs, durationMs: 10 };
}

function toSnapshot(results: readonly ControlResultEnvelope[]): ControlRunSnapshot {
    return {
        runId: 'run',
        createdAtEpochMs: 1,
        updatedAtEpochMs: 2,
        agents: [],
        commands: [],
        results: [...results],
        events: [],
        stats: [],
        reports: [],
        heartbeats: []
    };
}

interface RecordingPorts extends WaitOutFailedCellSendsPorts {
    readonly snapshotReads: number[];
    readonly sleeps: number[];
}

function toRecordingPorts(): RecordingPorts {
    const snapshotReads: number[] = [];
    const sleeps: number[] = [];
    return {
        snapshotReads,
        sleeps,
        readSnapshot: async () => {
            snapshotReads.push(snapshotReads.length + 1);
            return toSnapshot([failedRoot]);
        },
        sleep: async (ms) => {
            sleeps.push(ms);
        },
        now: () => NOW_EPOCH_MS
    };
}

describe('waitOutFailedCellSends, between a cell and the next on the same pages', () => {
    const roleRoots = [{ recipe: origin, commandId: failedRoot.commandId }];

    it('holds the next cell after a failed cell until the failed cell\'s last send expired', async () => {
        const ports = toRecordingPorts();

        await waitOutFailedCellSends({ scenarioKey: 'relayed-gap-renewal', outcome: 'failed', roleRoots }, ports);

        expect(ports.sleeps).toEqual([SENT_AT_EPOCH_MS + LIFETIME_MS - NOW_EPOCH_MS]);
    });

    it('starts the next cell at once after a passed cell, without reading the run', async () => {
        const ports = toRecordingPorts();

        await waitOutFailedCellSends({ scenarioKey: 'relayed-gap-renewal', outcome: 'passed', roleRoots }, ports);

        expect({ snapshotReads: ports.snapshotReads, sleeps: ports.sleeps }).toEqual({ snapshotReads: [], sleeps: [] });
    });

    it('does not wait after a failed cell whose sends all expired', async () => {
        const ports = { ...toRecordingPorts(), now: () => SENT_AT_EPOCH_MS + LIFETIME_MS + 1 };

        await waitOutFailedCellSends({ scenarioKey: 'relayed-gap-renewal', outcome: 'failed', roleRoots }, ports);

        expect(ports.sleeps).toEqual([]);
    });
});
