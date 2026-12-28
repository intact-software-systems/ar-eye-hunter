import { expect, it } from 'vitest';

import { computeRtcPoolPressure } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/compute-rtc-pool-pressure.ts';

it('sums the waits for a connection and the event loop lag of one API process, and leaves invalid rows out', () => {
    const lease = { kind: 'lease', leaseKind: 'transaction', waitedMs: 12, atEpochMs: 60 };
    const lag = {
        type: 'rallar.timing',
        component: 'runtime',
        operation: 'event-loop-lag',
        status: 'ok',
        durationMs: 1000,
        atEpochMs: 1000,
        details: { sampleCount: 10, maxLagMs: 30, p50LagMs: 2 }
    };
    const report = computeRtcPoolPressure([lag, { ...lag, details: { ...lag.details, sampleCount: 0 } }], [
        lease,
        { ...lease, leaseKind: 'reserve', waitedMs: 800 },
        { ...lease, leaseKind: 'invalid', waitedMs: 999 },
        { ...lease, waitedMs: -1 },
        { kind: 'query', queryPreSendMs: 999 }
    ]);
    expect(report).toEqual({
        transactionLeases: 1,
        reserveLeases: 1,
        leaseWaitMs: { measured: 2, median: 406, p95: 800, max: 800 },
        eventLoopMaxLagMs: { measured: 1, median: 30, p95: 30, max: 30 }
    });
});
