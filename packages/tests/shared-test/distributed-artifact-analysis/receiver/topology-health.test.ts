import { computeTopologyHealth } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-topology-health.ts';
import { expect, it } from 'vitest';

const start = { kind: 'register', status: 'started', atEpochMs: 10, leaseDurationMs: 30000 };
const renew = { ...start, kind: 'renew', atEpochMs: 10010 };
const events = [start, { ...start, status: 'registered', atEpochMs: 45 }, renew];
const shutdown = { kind: 'shutdown', source: 'delivery', reason: 'lease-deadline', atEpochMs: 30012 };
const input = { events, pool: [], timings: [], firstCleanupAtEpochMs: 31000, hold: null };

it('attributes the deadline to the request start and clips pool and worker observations at shutdown', () => {
    const query = { kind: 'query', atEpochMs: 20000, queryPreSendMs: 55 };
    const dispatch = { component: 'rtc-signaling-queue', operation: 'dequeued', atEpochMs: 20000 };
    const report = computeTopologyHealth({
        ...input,
        events: [...events, shutdown, { ...renew, status: 'renewed', atEpochMs: 30013 }],
        pool: [query, { ...query, atEpochMs: 30013, queryPreSendMs: 100 }],
        timings: [dispatch, { ...dispatch, atEpochMs: 5 }]
    });
    expect(report).toMatchObject({
        registered: true,
        shutdown: { ...shutdown, deadlineDeltaMs: 2, pendingMs: 20002, signalDequeues: 1, queryPreSendMs: { max: 55, measured: 1 } }
    });
});
it('separates a held reply from an unfinished renewal and excludes cleanup', () => {
    const reply = { ...renew, status: 'renewed', atEpochMs: 10100, leaseExpiresAtEpochMs: 40049 };
    const run = { ...input, events: [...events, reply, shutdown], hold: { atEpochMs: 10101, leaseDurationMs: 30000 } };
    expect(computeTopologyHealth(run)?.shutdown).toMatchObject({ deadlineDeltaMs: 2, pendingMs: null, heldMs: 19911, reportedExpiryAfterShutdownMs: 10037 });
    expect(computeTopologyHealth({ ...run, firstCleanupAtEpochMs: 30012 })?.shutdown).toBeNull();
    expect(computeTopologyHealth({ ...run, firstCleanupAtEpochMs: null })).toBeNull();
});
