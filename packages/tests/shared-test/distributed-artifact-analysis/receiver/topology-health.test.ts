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

it('measures cadence, prior lease margin and isolated driver timing separately from overlapping work', () => {
    const first = { ...renew, atEpochMs: 10200, heartbeatIntervalMs: 10000 };
    const reply = {
        ...renew,
        atEpochMs: 16334,
        status: 'renewed',
        assignmentMs: 4498,
        poolMax: 5,
        reserved: false,
        waiting: 550,
        queryPreSendMs: 4500,
        queryResponseMs: 1600,
        queryCompletionMs: 10
    };
    const query = { kind: 'query', atEpochMs: 12000, queryPreSendMs: 5100 };
    const dispatch = { component: 'rtc-signaling-queue', operation: 'dequeued', atEpochMs: 15000 };
    const report = computeTopologyHealth({
        ...input,
        events: [...events.slice(0, 2), first, reply, { ...first, atEpochMs: 22000 }, { ...reply, atEpochMs: 31000 }],
        pool: [query, { ...query, atEpochMs: 16334 }],
        timings: [dispatch, { ...dispatch, atEpochMs: 31000 }]
    });
    expect(report?.renewals).toMatchObject([
        {
            outcome: 'renewed',
            startAtEpochMs: 10200,
            intervalMs: 10155,
            intervalDeltaMs: 155,
            repositoryMs: 6134,
            deadlineMarginMs: 13676,
            pendingMs: null,
            driver: {
                assignmentMs: 4498,
                waiting: 550,
                poolMax: 5,
                reserved: false,
                queryPreSendMs: 4500,
                queryResponseMs: 1600,
                queryCompletionMs: 10
            },
            activity: { signalDequeues: 1, queryPreSendMs: { measured: 1, max: 5100 } }
        },
        {
            outcome: 'pending',
            intervalMs: 11800,
            intervalDeltaMs: 1800,
            repositoryMs: null,
            pendingMs: 9000,
            deadlineMarginMs: 9200,
            driver: null,
            activity: { signalDequeues: 0 }
        }
    ]);
});

it('distinguishes an observed protected dispatch from missing or invalid pool evidence', () => {
    const reply = {
        ...renew,
        status: 'renewed',
        atEpochMs: 10015,
        queryPreSendMs: 1,
        queryResponseMs: 3,
        queryCompletionMs: 1
    };
    const driver = (row: typeof reply) => computeTopologyHealth({ ...input, events: [...events, row] })?.renewals[0].driver;
    const protectedReply = { ...reply, poolMax: 5, reserved: true };
    expect(driver(protectedReply)).toMatchObject({ poolMax: 5, reserved: true });
    const missing = { poolMax: null, reserved: null };
    expect(driver(reply)).toMatchObject(missing);
    const invalid = { ...reply, poolMax: 0, reserved: 'false' };
    expect(driver(invalid)).toMatchObject(missing);
});

it('reports a deliberate hold even before a fence and keeps incomplete SQL timings unavailable', () => {
    const reply = { ...renew, atEpochMs: 10015, status: 'renewed', queryPreSendMs: 5 };
    const run = { ...input, events: [...events, reply, shutdown], hold: { atEpochMs: 10016 }, firstCleanupAtEpochMs: 20000 };
    expect(computeTopologyHealth(run)?.renewals).toMatchObject([
        { outcome: 'held', driver: null, repositoryMs: 5, deadlineMarginMs: 19995, intervalDeltaMs: null }
    ]);
    expect(computeTopologyHealth({ ...run, hold: { atEpochMs: 20000 } })?.renewals[0].outcome).toBe('renewed');
});
it('marks only the renewal whose database reply preceded the hold, retaining earlier natural renewals', () => {
    const first = { ...renew, status: 'renewed', atEpochMs: 10100 };
    const run = { ...input, events: [...events, first, { ...renew, atEpochMs: 20010 }, { ...first, atEpochMs: 20018 }, shutdown], hold: { atEpochMs: 20018 } };
    expect(computeTopologyHealth(run)?.renewals.map((r) => r.outcome)).toEqual(['renewed', 'held']);
});

it('retains a rejected response journaled before shutdown in the same millisecond', () => {
    const rejected = { ...renew, atEpochMs: 10100, status: 'lease-lost' };
    const failure = { ...shutdown, atEpochMs: 10100, reason: 'renewal-rejected' };
    expect(computeTopologyHealth({ ...input, events: [...events, rejected, failure] })).toMatchObject({
        renewals: [{ outcome: 'lease-lost', repositoryMs: 90 }],
        shutdown: { pendingMs: null }
    });
});

it('preserves late query evidence without rewriting the renewal pending at shutdown', () => {
    const driver = { queryPreSendMs: 20804.65, queryResponseMs: 831.33, queryCompletionMs: 0.001 };
    const failure = { ...shutdown, atEpochMs: 30010 };
    const reply = { ...renew, status: 'lease-lost', atEpochMs: 31646, ...driver };
    const run = { ...input, events: [...events, failure, reply], firstCleanupAtEpochMs: 32000 };
    expect(computeTopologyHealth(run)).toMatchObject({
        shutdown: { pendingMs: 20000, deadlineDeltaMs: 0 },
        renewals: [{
            outcome: 'pending',
            pendingMs: 20000,
            repositoryMs: null,
            driver: null,
            lateReply: { outcome: 'lease-lost', afterShutdownMs: 1636, repositoryMs: 21636, driver }
        }]
    });
    expect(computeTopologyHealth({ ...run, firstCleanupAtEpochMs: 31646 })?.renewals[0].lateReply).toBeNull();
    const restarted = [...events, failure, { ...renew, atEpochMs: 30011 }, reply];
    expect(computeTopologyHealth({ ...run, events: restarted })?.renewals[0].lateReply).toBeNull();
});
