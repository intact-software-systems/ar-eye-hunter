import { expect, it } from 'vitest';
import { computeRtcPoolPressure } from '../../../shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/compute-rtc-pool-pressure.ts';
import { computePublisherPool } from '../../../shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-publisher-pool.ts';
import type { ApiJsonObject } from '../../../shared/api/api-json-value.ts';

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

const dispatch = {
    type: 'rallar.timing',
    component: 'rtc-signaling-dispatch',
    operation: 'deliver',
    status: 'ok',
    atEpochMs: 102,
    durationMs: 95,
    traceId: relay.traceId,
    details: {
        senderId: relay.details.senderId,
        msgId: relay.details.msgId,
        ordinal: 7,
        startedAtEpochMs: 7,
        returnedAtEpochMs: 101,
        requestedMs: 0,
        heldMs: 0
    }
};

it('partitions pre-send around driver return and connection assignment, independently of pool capacity', () => {
    const report = computeRtcPoolPressure([relay, dispatch], [{ ...query, leased: 3, assignmentMs: 75 }]);
    expect(report.assignments).toEqual([{
        ordinal: 7,
        route: 'unclassified',
        ahead: null,
        transactionPick: null,
        preSendMs: 80,
        beforeDeferralMs: 1,
        deferredToAssignmentMs: 74,
        assignedToSendMs: 5,
        waiting: 3,
        fullyLeased: false
    }]);
    expect(JSON.stringify(report)).not.toContain('private-');
});

it('measures immediate assignment without inventing a pool wait', () => {
    const report = computeRtcPoolPressure([dispatch, relay], [{ ...query, deferredMs: null, assignmentMs: 3 }]);
    expect(report.assignments).toEqual([{
        ordinal: 7,
        route: 'unclassified',
        ahead: null,
        transactionPick: null,
        preSendMs: 80,
        beforeDeferralMs: 3,
        deferredToAssignmentMs: 0,
        assignedToSendMs: 77,
        waiting: null,
        fullyLeased: null
    }]);
});

it('excludes ambiguous, unrelated and out-of-window observations from the assignment split', () => {
    const sample = { ...query, assignmentMs: 75 };
    for (
        const rows of [
            [relay],
            [relay, dispatch, dispatch],
            [relay, { ...dispatch, traceId: 'another' }],
            [relay, { ...dispatch, details: { ...dispatch.details, returnedAtEpochMs: 99 } }],
            [relay, relay, dispatch]
        ]
    ) {
        expect(computeRtcPoolPressure(rows, [sample]).assignments).toEqual([]);
    }
    for (const rows of [[query], [sample, sample], [{ ...query, assignmentMs: 81 }], [{ ...query, assignmentMs: 0 }]]) {
        expect(computeRtcPoolPressure([relay, dispatch], rows).assignments).toEqual([]);
    }
});

it('withholds a dispatch breakdown if two distinct relay queries compete for the same ordinal', () => {
    const other = { ...relay, details: { ...relay.details, queryResponseMs: 6 } };
    const sample = { ...query, assignmentMs: 75 };
    const report = computeRtcPoolPressure([relay, dispatch, other], [sample, { ...sample, queryResponseMs: 6 }]);
    expect(report.assignments).toEqual([]);
});

it('keeps a query assigned synchronously but sent after dispatch returned', () => {
    const report = computeRtcPoolPressure([relay, dispatch], [{ ...query, assignmentMs: 0.25, waiting: null }]);
    expect(report.assignments).toEqual([{
        ordinal: 7,
        route: 'unclassified',
        ahead: null,
        transactionPick: null,
        preSendMs: 80,
        beforeDeferralMs: 0.25,
        deferredToAssignmentMs: 0,
        assignedToSendMs: 79.75,
        waiting: null,
        fullyLeased: null
    }]);
});

it('tracks work ahead at enqueue independently from the pool wait event after drain', () => {
    const ahead = { queries: 3, transactions: 4, reserves: 1, head: 'transaction' };
    const report = computeRtcPoolPressure([relay, dispatch], [{
        ...query,
        assignmentMs: 75,
        ahead: { ...ahead, text: 'private-statement' }
    }]);
    expect(report.assignments[0]).toMatchObject({ waiting: 3, ahead: { ...ahead, position: 9 } });
    expect(JSON.stringify(report)).not.toContain('private-');
});

it('distinguishes the first queued job from missing or contradictory queue evidence', () => {
    const empty = { queries: 0, transactions: 0, reserves: 0, head: null };
    function measure(ahead: ApiJsonObject) {
        return computeRtcPoolPressure([relay, dispatch], [{ ...query, assignmentMs: 75, ahead }]).assignments[0].ahead;
    }
    expect(measure(empty)).toEqual({ ...empty, position: 1 });
    for (
        const invalid of [
            { ...empty, head: 'transaction' },
            { ...empty, head: 'unknown', queries: 1 },
            { ...empty, queries: 1 },
            { ...empty, transactions: -1 },
            { ...empty, reserves: 0.5 }
        ]
    ) {
        expect(measure(invalid)).toBeNull();
    }
});

it('reports only complete connection partitions from a blocked transaction at the head', () => {
    const ahead = { queries: 0, transactions: 2, reserves: 0, head: 'transaction' };
    const pick = { connections: 5, opening: 1, leased: 1, inflight: 3, unavailable: 1, typesPending: false };
    const types = { ...pick, leased: 0, inflight: 0, unavailable: 0, typesPending: true };
    function measure(transactionPick: ApiJsonObject, overrides: ApiJsonObject = {}) {
        const row = { ...query, assignmentMs: 75, ahead, opening: 1, leased: 1, idle: 1, transactionPick, ...overrides };
        return computeRtcPoolPressure([relay, dispatch], [row]).assignments[0].transactionPick;
    }
    expect(measure({ ...pick, text: 'private-query' })).toEqual(pick);
    expect(measure(types)).toEqual(types);
    expect(measure({ ...types, leased: 1 })).toBeNull();
    expect(measure({ ...pick, inflight: 2 })).toBeNull();
    expect(measure({ ...pick, opening: -1 })).toBeNull();
    expect(measure(pick, { waiting: null })).toBeNull();
    expect(measure(pick, { ahead: { ...ahead, queries: 1, transactions: 1, head: 'query' } })).toBeNull();
    const mismatches: ApiJsonObject[] = [{ waiting: 2 }, { connections: 6 }, { opening: 0 }];
    for (const mismatch of mismatches) {
        expect(measure(pick, mismatch)).toBeNull();
        expect(measure(types, mismatch)).toBeNull();
    }
    expect(measure(pick, { leased: 2 })).toBeNull();
    expect(measure(pick, { idle: 2 })).toBeNull();
});

interface PublisherOptions {
    readonly reserveHead?: boolean;
    readonly unrelatedGenerationRead?: boolean;
    readonly firstCleanupAtEpochMs?: number | null;
    readonly operation?: string;
    readonly generationRead?: boolean;
    readonly reserved?: boolean;
}

function publisherPool(replicas: number, options: PublisherOptions = {}) {
    const { firstCleanupAtEpochMs = null, operation = 'local-send', generationRead = true, reserved = false } = options;
    const signal = { signalType: 'IceCandidate', candidateIndex: 0 } as const;
    const work = { ...dispatch.details, signal, status: 'ok', resumedAtEpochMs: 102, pendingAtDequeue: 0, drainEndedAtEpochMs: null };
    const expiration = {
        signal,
        queuedAtMs: 7,
        expiresAtMs: 101,
        residenceMs: 94,
        dispatchBusyMs: 94,
        handlerBusyMs: 94,
        busyMs: 94,
        uncoveredMs: 0,
        completeBatches: null
    };
    const trace = {
        observedQueue: [{
            publisher: 3,
            dispatches: [work],
            worker: null,
            peakOutstanding: 1,
            unmatchedDequeues: 0,
            seconds: [],
            expiredUnclaimed: [expiration, { ...expiration, queuedAtMs: 8, residenceMs: 93 }],
            unmeasuredExpirations: 0
        }]
    };
    const pool = [{
        ...query,
        assignmentMs: 75,
        generationRead,
        reserved,
        ahead: options.reserveHead
            ? { queries: 0, transactions: 0, reserves: 2, head: 'reserve' }
            : { queries: 0, transactions: 2, reserves: 0, head: 'transaction' },
        transactionPick: { connections: 5, opening: 0, leased: 5, inflight: 0, unavailable: 0, typesPending: false }
    }, { ...query, generationRead: options.unrelatedGenerationRead ?? false, reserved, queryPreSendMs: 50 }];
    const records = Array.from({ length: replicas }, () => [dispatch, { ...relay, operation }]);
    return computePublisherPool({
        firstCleanupAtEpochMs,
        trace,
        records,
        pools: records.map(() => pool),
        pressure: records.map((rows) => computeRtcPoolPressure(rows, pool))
    });
}

it('separates dispatches completed strictly before cleanup and retains the full assignment evidence', () => {
    expect(publisherPool(1)[0].beforeCleanup).toBeNull();
    for (const firstCleanupAtEpochMs of [6, 100, 101]) {
        expect(publisherPool(1, { firstCleanupAtEpochMs })[0]).toMatchObject({
            assignments: 1,
            beforeCleanup: { matchedDispatches: 0, assignments: 0, preSendMs: null }
        });
    }
    expect(publisherPool(1, { firstCleanupAtEpochMs: 102 })[0].beforeCleanup).toMatchObject({
        matchedDispatches: 1,
        assignments: 1,
        byRoute: { localShared: { preSendMs: 80, waiting: 1 } }
    });
});

it('does not count an unrelated generation read as a local assignment when only cluster publication matched', () => {
    const [report] = publisherPool(1, {
        operation: 'cluster-notice',
        generationRead: false,
        unrelatedGenerationRead: true,
        firstCleanupAtEpochMs: 102
    });
    expect(report.generationReads).toBe(1);
    expect(report.beforeCleanup?.byRoute).toMatchObject({
        clusterNotice: { assignments: 1 },
        localShared: { assignments: 0, preSendMs: null },
        localReserved: { assignments: 0, preSendMs: null }
    });
});

it('attributes whole publisher dispatches to the API driver, partitioning pre-send and preserving other work', () => {
    const [report] = publisherPool(1);
    expect(report).toMatchObject({
        publisher: 3,
        dispatches: 1,
        matchedDispatches: 1,
        generationReads: 1,
        reservedReads: 0,
        byRoute: { localShared: { assignments: 1, preSendMs: 80 } },
        waitingToAssignmentMs: 74,
        transactionHeadToAssignmentMs: 74,
        assignments: 1,
        otherPreSendMs: { measured: 1, max: 50 },
        expiryWindows: [
            { assignments: 1, preSendMs: 80, beforeDeferralMs: 1, deferredToAssignmentMs: 74, assignedToSendMs: 5, blockedTransaction: 1, fullyLeased: 1 },
            { assignments: 0, preSendMs: null }
        ]
    });
    expect(JSON.stringify(report)).not.toContain('private-');
});

it('does not infer API placement from ordinal and time shared by two replicas', () => {
    for (const report of publisherPool(2)) {
        expect(report).toMatchObject({ publisher: null, matchedDispatches: 0, assignments: 0, expiryWindows: [] });
    }
});

it('separates reserved local currentness reads from shared cluster publication and rejects conflicting attribution', () => {
    const [local] = publisherPool(1, { reserved: true });
    expect(local.byRoute).toMatchObject({
        localReserved: { assignments: 1, preSendMs: 80 },
        localShared: { assignments: 0, preSendMs: null },
        clusterNotice: { assignments: 0 },
        unclassified: { assignments: 0 }
    });
    const [cluster] = publisherPool(1, { operation: 'cluster-notice', generationRead: false });
    expect(cluster.byRoute.clusterNotice).toMatchObject({ assignments: 1, waitingToAssignmentMs: 74 });
    for (const [report] of [publisherPool(1, { operation: 'cluster-notice' }), publisherPool(1, { generationRead: false, reserved: true })]) {
        expect(report.byRoute.unclassified).toMatchObject({ assignments: 1, preSendMs: 80 });
    }
});

it('separates reserved batch acquisition from measured driver phases for either lease queue head', () => {
    const timing = { ...relay, details: { ...relay.details, queryPreSendMs: 2 } };
    const batch = {
        ...query,
        queryPreSendMs: 2,
        generationRead: true,
        reserved: false,
        leaseWaitMs: 70,
        assignmentMs: 70,
        deferredMs: 70,
        transactionPick: { connections: 5, opening: 0, leased: 5, inflight: 0, unavailable: 0, typesPending: false }
    };
    for (const head of ['transaction', 'reserve']) {
        const record = { ...batch, ahead: { queries: 0, transactions: 1, reserves: 1, head } };
        const report = computeRtcPoolPressure([timing, dispatch], [record]);
        expect(report.overall).toMatchObject({ measured: 1, correlated: 1, preSendMs: 72, deferredWithWaitMs: 70 });
        expect(report.assignments).toMatchObject([{
            ordinal: 7,
            route: 'localShared',
            preSendMs: 72,
            beforeDeferralMs: 0,
            deferredToAssignmentMs: 70,
            assignedToSendMs: 2,
            transactionPick: batch.transactionPick,
            waiting: 3
        }]);
    }
    for (
        const records of [
            [batch, batch],
            [{ ...batch, leaseWaitMs: 99, assignmentMs: 99 }],
            [{ ...batch, leaseWaitMs: null }],
            [{ ...batch, assignmentMs: 71 }]
        ]
    ) {
        expect(computeRtcPoolPressure([timing, dispatch], records).assignments).toEqual([]);
    }
});

it('keeps reserve-head waits distinct from transaction-head pressure', () => {
    const [report] = publisherPool(1, { reserveHead: true });
    expect(report).toMatchObject({
        waiting: 1,
        blockedTransaction: 0,
        transactionHeadToAssignmentMs: null,
        blockedReserve: 1,
        reserveHeadToAssignmentMs: 74
    });
});
