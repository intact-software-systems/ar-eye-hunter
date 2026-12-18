import { computeFormationPressure } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-formation-pressure.ts';
import { expect, it } from 'vitest';

const marker = { openingAtEpochMs: 100, armedAtEpochMs: 150 };
const started = { kind: 'started', ordinal: 1, atEpochMs: 30200, delayMs: 19000, aborted: false };
const released = { ...started, kind: 'released', atEpochMs: 49200 };
const window = { marker, treatment: { mode: 'delay', delayMs: 19000 } as const, firstCleanupAtEpochMs: 50000, timings: [], pool: [] };
it('counts overlapping requests once and separates censored and aborted releases', () => {
    const events = [started, { ...started, ordinal: 2 }, { ...started, ordinal: 3 }, { ...started, ordinal: 4 }, released, {
        ...released,
        ordinal: 2,
        aborted: true
    }, { ...released, ordinal: 3, atEpochMs: 50000 }];
    expect(computeFormationPressure({ ...window, events })).toMatchObject({
        firstStartAfterOpeningMs: 30100,
        firstStartAtEpochMs: 30200,
        lastReleaseAfterFirstStartMs: 19000,
        peakHeld: 4,
        started: 4,
        aborted: 1,
        unfinished: 2,
        verified: 2,
        heldMs: { measured: 2, median: 19000, p95: 19000, max: 19000 }
    });
});
it('does not credit missing markers, shortened holds, or events outside the active run', () => {
    expect(computeFormationPressure({ ...window, marker: null, events: [] }).verified).toBe(0);
    for (
        const events of [[released], [started, started], [started, { ...released, atEpochMs: 49197 }], [started, { ...released, delayMs: 18000 }], [{
            ...started,
            atEpochMs: 149
        }], [started, released, released]]
    ) {
        expect(() => computeFormationPressure({ ...window, events })).toThrow();
    }
    expect(() => computeFormationPressure({ ...window, marker: null, events: [started] })).toThrow();
    expect(() => computeFormationPressure({ ...window, marker: { ...marker, armedAtEpochMs: 99 }, events: [started] })).toThrow();
});

const request = { kind: 'started', ordinal: 1, atEpochMs: 30200, status: null };
const completed = { ...request, kind: 'released', atEpochMs: 30207, status: 200 };
const load = { ...window, treatment: { mode: 'load', limit: 3, concurrency: 2 } as const };
it('counts only successful completed API reads, distinguishes errors and excludes teardown', () => {
    const events = [request, { ...request, ordinal: 2 }, completed, { ...request, ordinal: 3, atEpochMs: 30208 }, {
        ...completed,
        ordinal: 2,
        status: 503,
        atEpochMs: 30210
    }, { ...completed, ordinal: 3, atEpochMs: 50000 }];
    const lag = {
        type: 'rallar.timing',
        component: 'runtime',
        operation: 'event-loop-lag',
        status: 'ok',
        durationMs: 1000,
        atEpochMs: 32000,
        details: { maxLagMs: 9, p50LagMs: 3, sampleCount: 20 }
    };
    const lease = { kind: 'lease', leaseKind: 'transaction', waitedMs: 5, atEpochMs: 31000 };
    expect(
        computeFormationPressure({
            ...load,
            events,
            timings: [lag, { ...lag, atEpochMs: 1000 }, { ...lag, atEpochMs: 50000 }],
            pool: [lease, { ...lease, atEpochMs: 100 }]
        })
    ).toMatchObject({
        mode: 'load',
        lastReleaseAfterFirstStartMs: 10,
        started: 3,
        verified: 1,
        failed: 1,
        peakHeld: 2,
        unfinished: 1,
        handlerMs: { measured: 1, max: 7 },
        eventLoopMaxLagMs: { measured: 1, max: 9 },
        transactionWaitMs: { measured: 1, max: 5 }
    });
});
it('rejects invalid load evidence, including fanout beyond either bound', () => {
    for (
        const events of [[request, request], [request, { ...completed, atEpochMs: 30190 }], [request, released], [request, { ...request, ordinal: 2 }, {
            ...request,
            ordinal: 3
        }], [{ ...request, status: 200 }]]
    ) {
        expect(() => computeFormationPressure({ ...load, events })).toThrow();
    }
    expect(() => computeFormationPressure({ ...load, treatment: { ...load.treatment, limit: 1 }, events: [request, completed, { ...request, ordinal: 2 }] }))
        .toThrow();
});
