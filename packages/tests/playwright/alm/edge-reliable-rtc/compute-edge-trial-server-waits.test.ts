import { describe, expect, it } from 'vitest';

import {
    computeEdgeTrialServerSeconds,
    toEdgeTrialServerTimingRows
} from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/compute-edge-trial-server-waits.ts';

const toDrain = (atEpochMs: number, queueWaitMs: number, signalDispatches: number, otherDispatches: number) =>
    JSON.stringify({
        type: 'rallar.timing',
        component: 'ws-volatile-worker',
        operation: 'effect-drain',
        atEpochMs,
        details: { queueWaitMs, signalDispatches, otherDispatches }
    });

describe('the seconds of a server log', () => {
    it('hold the longest wait of a batch with signalling, what was handed on, and the processor time beside it', () => {
        const rows = toEdgeTrialServerTimingRows(
            ['Server started', toDrain(1_100, 40, 1, 2), toDrain(1_900, 700, 0, 5), toDrain(2_500, 90, 3, 0), '{"other":1}'].join('\n')
        );
        const samples = [{ atMs: 1_000, cpuMs: 0 }, { atMs: 2_000, cpuMs: 900 }, { atMs: 3_000, cpuMs: 1_000 }];

        expect(computeEdgeTrialServerSeconds(rows, samples)).toEqual([
            { signalWaitMs: 40, signalDispatches: 1, otherDispatches: 7, cpuShare: 0.9 },
            { signalWaitMs: 90, signalDispatches: 3, otherDispatches: 0, cpuShare: 0.1 }
        ]);
    });
});
