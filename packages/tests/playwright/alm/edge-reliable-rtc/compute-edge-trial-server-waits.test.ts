import { describe, expect, it } from 'vitest';

import {
    computeEdgeTrialServerWork,
    toEdgeTrialServerTimingRows
} from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/compute-edge-trial-server-waits.ts';

const toLine = (component: string, operation: string, atEpochMs: number, details: object) =>
    JSON.stringify({ type: 'rallar.timing', component, operation, atEpochMs, durationMs: 30, details });

describe('what the server did in a stretch of a run', () => {
    it('counts the rows and the processor time inside it alone', () => {
        const rows = toEdgeTrialServerTimingRows(
            [
                'Server started',
                '{"other":1}',
                toLine('rtc-signaling-queue', 'queued', 1_100, { queueAgeMs: 0 }),
                toLine('rtc-signaling-queue', 'dequeued', 1_800, { queueAgeMs: 700 }),
                toLine('rtc-signaling-queue', 'dequeued', 3_500, { queueAgeMs: 9_000 }),
                toLine('runtime', 'event-loop-lag', 1_900, { maxLagMs: 40, p50LagMs: 1 }),
                toLine('ws-volatile-worker', 'effect-drain', 1_700, { signalDispatches: 0, otherDispatches: 5 }),
                toLine('ws-volatile-worker', 'effect-drain', 1_800, { signalDispatches: 1, otherDispatches: 2 })
            ].join('\n')
        );
        const cpuSamples = [{ atMs: 1_000, cpuMs: 0 }, { atMs: 2_000, cpuMs: 900 }, { atMs: 3_000, cpuMs: 1_000 }];

        expect(computeEdgeTrialServerWork({ rows, cpuSamples, fromMs: 1_000, untilMs: 3_000 })).toEqual({
            signalWaitsMs: [700],
            threadHoldUpsMs: [40],
            otherDispatches: 7,
            workerBusyMs: 60,
            cpuShare: 0.9
        });
    });
});
