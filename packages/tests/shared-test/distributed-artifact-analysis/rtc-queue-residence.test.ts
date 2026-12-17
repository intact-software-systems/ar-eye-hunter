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
        completeBatches: { batches: 2, claimed: 6, signalDispatches: 4, runMs: 10, rescheduled: 2 }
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
