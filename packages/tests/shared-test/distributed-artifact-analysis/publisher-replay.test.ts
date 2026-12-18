import { computeRtcSignalingTrace } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/compute-rtc-signaling-trace.ts';
import { computePublisherReplay } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-publisher-replay.ts';
import { ALWorkLoop } from '@shared/alm/work/al-work-loop.ts';
import { expect, it } from 'vitest';
import { captureOutboundWorkRunnable } from '../../shared/alm/outbound-runtime-test-fixture.ts';
import { createEngine, fakePort, toTestALWorkReadySelection } from '../../shared/alm/work/al-work-test-entries.ts';
import { createManualTimers } from '../../shared/resilience/manual-timers.ts';

const offer = { signalType: 'Offer', negotiationIndex: 0, messageIndex: 0 } as const;
const answer = { ...offer, signalType: 'Answer' } as const;
const ice = { signalType: 'IceCandidate', candidateIndex: 0 } as const;
function dispatch(signal: typeof offer | typeof answer | typeof ice, ordinal: number) {
    const start = ordinal * 100;
    return {
        signal,
        ordinal,
        status: 'ok',
        startedAtEpochMs: start,
        returnedAtEpochMs: start + 100,
        resumedAtEpochMs: start + 100,
        requestedMs: 0,
        heldMs: 0,
        pendingAtDequeue: 1,
        drainEndedAtEpochMs: null
    };
}
function message(atEpochMs: number) {
    return {
        transport: [],
        outcome: 'received',
        server: [{ source: 'rtc-signaling-relay', stage: 'local-send', status: 'ok', atEpochMs, queryPreSendMs: 60, queryResponseMs: 30, queryCompletionMs: 1 }]
    };
}
function trace() {
    const queue = {
        publisher: 1,
        worker: null,
        seconds: [],
        unmatchedDequeues: 0,
        peakOutstanding: 4,
        unmeasuredExpirations: 0,
        dispatches: [dispatch(offer, 1), dispatch(answer, 2), dispatch(ice, 3)],
        expiredUnclaimed: [{
            signal: offer,
            queuedAtMs: 101,
            expiresAtMs: 400,
            residenceMs: 299,
            dispatchBusyMs: 299,
            handlerBusyMs: 299,
            busyMs: 299,
            uncoveredMs: 0,
            completeBatches: null
        }]
    };
    return {
        ...computeRtcSignalingTrace({ runId: 'test', events: [], timings: [] }),
        observedQueue: [queue],
        negotiations: [{
            offerer: null,
            answerer: null,
            answerTiming: null,
            offer: { messages: [message(190)], decisions: [] },
            answer: { messages: [message(290)], decisions: [] }
        }],
        iceCandidates: [{ ...message(390), generation: 1, sender: null, recipient: null }]
    };
}

it('separates complete dispatches inside each expiry window and measures closed dispatch span', () => {
    expect(computePublisherReplay(trace())[0]).toMatchObject({
        completedPerSecond: 10,
        phases: { handlerMs: 300, preSendMs: 180, responseMs: 90, completionMs: 3 },
        expiryWindows: [{ complete: 2, phases: { handlerMs: 200, preSendMs: 120, responseMs: 60, completionMs: 2 } }]
    });
});

it('does not assign ambiguous query costs or model a missing signal class', () => {
    const t = trace();
    const rows = t.negotiations[0].offer.messages[0].server;
    rows.push(rows[0]);
    expect(computePublisherReplay(t)[0].phases).toMatchObject({ measured: 2, preSendMs: 120 });
    t.observedQueue[0].dispatches.pop();
    expect(computePublisherReplay(t)[0].replay).toBeNull();
});

// Real loop, fake claim port and clock. Count starts strictly before the common deadline.
async function startsBeforeDeadline(removedMs: number) {
    const engine = createEngine();
    const run = captureOutboundWorkRunnable(engine);
    const claims = Array.from({ length: 110 }, (_, i) => ['offer', 'answer', 'ice-a', 'ice-b'].map((kind) => kind + i)).flat();
    let now = 0;
    let starts = 0;
    const loop = new ALWorkLoop({
        timers: createManualTimers(0),
        workerId: 'al-outbound:replay',
        port: fakePort({ claims, onRelease: () => {} }),
        queueEngine: engine,
        ownsQueueEngine: false,
        clock: { nowMs: () => now },
        pageSize: 16,
        readinessMemoryMs: 0,
        readNextReadyAtMs: async () => undefined,
        claimSuccessor: undefined,
        batchObservations: undefined,
        selectReady: async (port, size) => toTestALWorkReadySelection(await port.claim({ maxCount: size, observedEntries: undefined, heldTypes: new Set() })),
        runClaim: async (claim) => {
            if (now < 30000) {
                starts++;
                await Promise.resolve();
                now += (claim.entry.key.contextId.startsWith('ice') ? 150 : 100) - removedMs;
            }
            return { status: 'completed' };
        },
        diagnostics: undefined
    });
    try {
        for (let i = 0; i < claims.length; i += 16) {
            await run();
        }
        return starts;
    }
    finally {
        await loop.dispose();
    }
}
it('replays the fixed burst against the real serial work loop with one phase removed at a time', async () => {
    const t = trace();
    t.observedQueue[0].dispatches[2].returnedAtEpochMs = 450;
    t.observedQueue[0].dispatches[2].resumedAtEpochMs = 450;
    const replay = computePublisherReplay(t)[0].replay;
    expect(replay).toEqual({
        baseline: await startsBeforeDeadline(0),
        withoutPreSend: await startsBeforeDeadline(60),
        withoutResponse: await startsBeforeDeadline(30)
    });
    expect(replay).toEqual({ baseline: 240, withoutPreSend: 440, withoutResponse: 316 });
});

it('rejects phase attribution if one relay timestamp can belong to adjacent dispatches', () => {
    const t = trace();
    t.negotiations[0].offer.messages[0].server[0].atEpochMs = 200;
    t.observedQueue[0].dispatches[1] = dispatch(offer, 2);
    expect(computePublisherReplay(t)[0].phases.measured).toBe(1);
});

it('preserves missing coverage for publishers without dispatch instrumentation', () => {
    const t = trace();
    t.observedQueue[0].dispatches = [];
    t.observedQueue[0].unmeasuredExpirations = 2;
    expect(computePublisherReplay(t)[0]).toMatchObject({ unmeasuredExpirations: 2, expiryWindows: [{ completedPerSecond: null, replay: null }] });
});
