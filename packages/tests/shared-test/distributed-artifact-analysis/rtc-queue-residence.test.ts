import { expect, it } from 'vitest';

import { computeRtcSignalingTrace } from '../../../shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/compute-rtc-signaling-trace.ts';

const id = { senderId: 'private-sender', msgId: 'private-message', traceId: 'trace' };
const data = {
    ...id,
    localSessionId: id.senderId,
    peerSessionId: 'recipient',
    offerId: 'offer',
    connectionGeneration: 2,
    kind: 'signal-transport',
    disposition: 'submission'
};

function submission(signalType: string) {
    return {
        status: 'parsed' as const,
        lineNumber: 1,
        value: {
            agentId: 'a',
            kind: 'rtc-diagnostic',
            status: 'diagnostic',
            atEpochMs: 5,
            value: {
                kind: 'diagnostic',
                topic: 'rallar.browser.rtc.signaling_diagnostics',
                payload: { data: { ...data, signalType } }
            }
        }
    };
}

const timing = { type: 'rallar.timing', status: 'ok', durationMs: 0, traceId: id.traceId };
function queue(operation: string, atEpochMs: number, publisherId = 'one') {
    return {
        ...timing,
        component: 'rtc-signaling-queue',
        operation,
        atEpochMs,
        details: { ...id, publisherId, queueAgeMs: 0, expiresAtMs: 200 }
    };
}

function drain(atEpochMs: number, durationMs: number, publisherId = 'one') {
    return {
        ...timing,
        component: 'ws-volatile-worker',
        operation: 'effect-drain',
        atEpochMs,
        durationMs,
        details: {
            publisherId,
            claimedCount: 3,
            completedCount: 2,
            rescheduledCount: 1,
            rejectedCount: 0,
            signalDispatches: 2,
            otherDispatches: 1,
            selectionDurationMs: 1,
            claimDurationMs: 2,
            runDurationMs: 5,
            releaseDurationMs: 1,
            queueWaitMs: 2,
            deferredCount: 1
        }
    };
}

it('clips the union of same-publisher drains at expiry, counting only complete batches for claims and phases', () => {
    const report = computeRtcSignalingTrace({
        runId: 'run',
        events: [submission('Answer')],
        timings: [
            queue('expired-unclaimed', 500),
            drain(220, 40),
            drain(120, 40),
            drain(130, 20),
            drain(130, 20),
            drain(165, 10),
            drain(200, 100, 'other'),
            drain(300, 100),
            queue('queued', 100),
            queue('queued', 100)
        ]
    });
    expect(report.observedQueue[0].expiredUnclaimed).toMatchObject([{
        signal: { signalType: 'Answer', negotiationIndex: 0, messageIndex: 0 },
        queuedAtMs: 100,
        expiresAtMs: 200,
        residenceMs: 100,
        busyMs: 60,
        uncoveredMs: 40,
        completeBatches: {
            batches: 2,
            claimed: 6,
            signalDispatches: 4,
            runMs: 10,
            rescheduled: 2,
            longestBatch: { endedAtEpochMs: 130, durationMs: 20 }
        }
    }]);
    expect(JSON.stringify(report)).not.toContain('private-');
    expect(report.observedQueue[0].worker).toMatchObject({ batches: 5, busyMs: 180 });
});

it('keeps uncovered time visible when no drains were recorded', () => {
    const report = computeRtcSignalingTrace({
        runId: 'run',
        events: [submission('IceCandidate')],
        timings: [queue('queued', 100), queue('expired-unclaimed', 500), queue('expired-unclaimed', 500)]
    });
    expect(report.observedQueue[0].expiredUnclaimed).toMatchObject([{
        signal: { signalType: 'IceCandidate', candidateIndex: 0 },
        busyMs: 0,
        uncoveredMs: 100,
        completeBatches: null
    }]);
});

it.each([
    [queue('queued', 100, 'other')],
    [queue('queued', 100), queue('queued', 101)],
    [queue('queued', 100), queue('dequeued', 105)],
    [queue('queued', 250)]
])('does not infer an unclaimed window from conflicting or missing evidence %j', (...rows) => {
    const report = computeRtcSignalingTrace({
        runId: 'run',
        events: [submission('Offer')],
        timings: [queue('expired-unclaimed', 500), ...rows]
    });
    expect(report.observedQueue[0]).toMatchObject({ expiredUnclaimed: [], unmeasuredExpirations: 1 });
});

function dispatch() {
    return {
        ...timing,
        component: 'rtc-signaling-dispatch',
        operation: 'deliver',
        atEpochMs: 210,
        durationMs: 120,
        details: { ...id, ordinal: 1, startedAtEpochMs: 90, returnedAtEpochMs: 120, requestedMs: 120, heldMs: 90 }
    };
}

it('attributes a dispatch to one dequeue and clips its occupancy to another signal’s unclaimed lifetime', () => {
    const answer = submission('Answer');
    answer.value.value.payload.data.msgId = 'second';
    const waiting = [queue('queued', 80), queue('expired-unclaimed', 500)];
    for (const row of waiting) {
        row.details.msgId = 'second';
    }
    const report = computeRtcSignalingTrace({
        runId: 'run',
        events: [submission('IceCandidate'), answer],
        timings: [...waiting, queue('queued', 85), queue('dequeued', 90), dispatch(), drain(215, 130)]
    });
    expect(report.observedQueue[0]).toMatchObject({
        dispatches: [{
            ordinal: 1,
            signal: { signalType: 'IceCandidate', candidateIndex: 0 },
            pendingAtDequeue: 1,
            startedAtEpochMs: 90,
            returnedAtEpochMs: 120,
            resumedAtEpochMs: 210,
            drainEndedAtEpochMs: 215,
            heldMs: 90
        }],
        expiredUnclaimed: [{ dispatchBusyMs: 110, handlerBusyMs: 30 }]
    });
});

it('reports one longest batch with its actual phases, work and matched handler occupancy', () => {
    const longest = drain(215, 130, 'private-worker');
    longest.details.runDurationMs = 121;
    const other = drain(300, 80, 'private-worker');
    other.details.claimDurationMs = 55;
    other.details.signalDispatches = 0;
    const report = computeRtcSignalingTrace({
        runId: 'run',
        events: [submission('Offer')],
        timings: [queue('dequeued', 90, 'private-worker'), dispatch(), other, longest, drain(500, 400)]
    });
    expect(report.observedQueue[0].worker).toMatchObject({
        batches: 2,
        claimMs: 57,
        longestBatch: {
            endedAtEpochMs: 215,
            durationMs: 130,
            selectionMs: 1,
            claimMs: 2,
            runMs: 121,
            releaseMs: 1,
            claimed: 3,
            completed: 2,
            rescheduled: 1,
            rejected: 0,
            signalDispatches: 2,
            otherDispatches: 1,
            matchedDispatches: 1,
            dispatchBusyMs: 120,
            handlerBusyMs: 30
        }
    });
    expect(JSON.stringify(report)).not.toContain('private-worker');
});

it('excludes dispatches contained in multiple drains from the longest batch', () => {
    const report = computeRtcSignalingTrace({
        runId: 'run',
        events: [submission('Offer')],
        timings: [queue('dequeued', 90), dispatch(), drain(215, 130), drain(215, 140)]
    });
    expect(report.observedQueue[0].worker?.longestBatch).toMatchObject({
        matchedDispatches: 0,
        dispatchBusyMs: 0,
        handlerBusyMs: 0
    });
});

it('leaves ambiguous dispatches unattributed across publishers', () => {
    const report = computeRtcSignalingTrace({
        runId: 'run',
        events: [submission('Offer')],
        timings: [queue('dequeued', 90), queue('dequeued', 90, 'other'), dispatch()]
    });
    expect(report.observedQueue.map((queue) => queue.dispatches)).toEqual([[], []]);
});

it.each(
    [
        ['Answer', 'IceCandidate', false, 0],
        ['IceCandidate', 'Answer', true, 1]
    ] as const
)('counts pending signals in journal order when %s dequeues and %s queues in one millisecond', (active, other, queuedFirst, pending) => {
    const waiting = submission(other);
    waiting.value.value.payload.data.msgId = 'second';
    const enqueue = queue('queued', 90);
    enqueue.details.msgId = 'second';
    const dequeue = queue('dequeued', 90);
    const simultaneous = queuedFirst ? [enqueue, dequeue] : [dequeue, enqueue];
    const report = computeRtcSignalingTrace({
        runId: 'run',
        events: [submission(active), waiting],
        timings: [queue('queued', 80), ...simultaneous, dispatch()]
    });
    expect(report.observedQueue[0].dispatches).toMatchObject([{ pendingAtDequeue: pending }]);
});
