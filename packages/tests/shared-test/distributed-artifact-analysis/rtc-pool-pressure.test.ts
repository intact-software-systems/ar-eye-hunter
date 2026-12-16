import { expect, it } from 'vitest';
import { computeRtcPoolPressure } from '../../../shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/compute-rtc-pool-pressure.ts';

const phases = { queryPreSendMs: 80, queryResponseMs: 5, queryCompletionMs: 1 };
const query = {
    kind: 'query',
    atEpochMs: 99,
    ...phases,
    deferredMs: 79,
    connections: 5,
    leased: 5,
    waiting: 3,
    opening: 0,
    idle: 0
};
const relay = {
    type: 'rallar.timing',
    component: 'rtc-signaling-relay',
    operation: 'local-send',
    status: 'ok',
    traceId: 'private-trace',
    sessionId: 'private-session',
    durationMs: 90,
    atEpochMs: 100,
    details: { senderId: 'private-sender', msgId: 'private-msg', recipientCount: 1, sentCount: 1, queryCount: 1, ...phases }
};
const drain = {
    type: 'rallar.timing',
    component: 'ws-volatile-worker',
    operation: 'effect-drain',
    status: 'ok',
    durationMs: 101,
    atEpochMs: 105,
    details: {
        publisherId: 'private-publisher',
        claimedCount: 1,
        completedCount: 1,
        rejectedCount: 0,
        rescheduledCount: 0,
        deferredCount: 0,
        signalDispatches: 1,
        otherDispatches: 0,
        selectionDurationMs: 1,
        claimDurationMs: 1,
        runDurationMs: 98,
        releaseDurationMs: 1,
        queueWaitMs: 30
    }
};

it('separates observed queued deferral from response and unrelated lease waits on one replica', () => {
    const lease = { kind: 'lease', leaseKind: 'transaction', waitedMs: 12, atEpochMs: 60 };
    const report = computeRtcPoolPressure([relay, drain], [
        query,
        lease,
        { ...lease, leaseKind: 'reserve', atEpochMs: 106, waitedMs: 800 },
        { ...lease, leaseKind: 'invalid', waitedMs: 999 },
        { ...query, queryPreSendMs: 12 }
    ]);
    expect(report.longestBatch).toMatchObject({
        durationMs: 101,
        measured: 1,
        correlated: 1,
        preSendMs: 80,
        responseMs: 5,
        deferredWithWaitMs: 79,
        fullyLeased: 1,
        fullyLeasedDeferredMs: 79,
        peakWaiting: 3,
        leaseWaitMs: { measured: 1, max: 12 },
        transactionLeases: 1,
        reserveLeases: 0
    });
    expect(report.overall).toMatchObject({ transactionLeases: 1, reserveLeases: 1, leaseWaitMs: { measured: 2, max: 800 } });
    expect(JSON.stringify(report)).not.toContain('private-');
});

it('requires time for all three driver phases within the relay, allowing fractional milliseconds', () => {
    const fractional = { queryCompletionMs: 1.6 };
    const measured = { ...relay, details: { ...relay.details, ...fractional } };
    const sample = { ...query, ...fractional };
    for (const atEpochMs of [11, 95]) {
        expect(computeRtcPoolPressure([measured], [{ ...sample, atEpochMs }]).overall.correlated).toBe(0);
    }
    expect(computeRtcPoolPressure([measured], [{ ...sample, atEpochMs: 96 }]).overall.correlated).toBe(1);
});

it('leaves ambiguous or impossible timings unattributed and never imputes pool waiting from deferral alone', () => {
    for (const rows of [[query, query], [{ ...query, deferredMs: 81 }], [{ ...query, atEpochMs: 101 }]]) {
        expect(computeRtcPoolPressure([relay], rows).overall.correlated).toBe(0);
    }
    expect(computeRtcPoolPressure([relay, relay], [query]).overall.correlated).toBe(0);
    expect(computeRtcPoolPressure([relay], [query, { ...query, deferredMs: 81 }]).overall.correlated).toBe(0);
    const unobserved = { ...query, waiting: null, connections: null, idle: null, opening: null, leased: null };
    expect(computeRtcPoolPressure([relay], [unobserved])).toMatchObject({
        longestBatch: null,
        overall: { correlated: 1, deferredWithWaitMs: 0, deferredMs: 79, fullyLeased: 0 }
    });
});
