import type { RtcSignalingTrace } from './compute-rtc-signaling-trace.ts';
import type { VolatileDrain } from './decode-rtc-timing.ts';
import type { Message } from './join-rtc-api-timing.ts';

export interface ObservedQueue {
    readonly publisher: number;
    readonly worker: ReturnType<typeof summarizeWorker>;
    readonly peakOutstanding: number;
    readonly unmatchedDequeues: number;
    readonly seconds: readonly QueueSecond[];
    readonly expiredUnclaimed: readonly QueueResidence[];
    readonly unmeasuredExpirations: number;
}

type Signal =
    | { readonly signalType: 'IceCandidate'; readonly candidateIndex: number; }
    | { readonly signalType: 'Offer' | 'Answer'; readonly negotiationIndex: number; readonly messageIndex: number; };

interface QueueResidence {
    readonly signal: Signal;
    readonly queuedAtMs: number;
    readonly expiresAtMs: number;
    readonly residenceMs: number;
    readonly busyMs: number;
    readonly uncoveredMs: number;
    readonly completeBatches: ReturnType<typeof summarizeWorker>;
}

interface QueueSecond {
    readonly epochSecond: number;
    readonly dequeued: number;
    readonly outstanding: number;
}

interface QueueTransition {
    readonly atEpochMs: number;
    readonly stage: string;
    readonly signal: Signal;
    readonly expiresAtMs: number;
}

/** Observed run messages only, never total broker depth. Missing journal rows can bias either direction. */
export function computeObservedQueue(
    { negotiations, iceCandidates }: Pick<RtcSignalingTrace, 'negotiations' | 'iceCandidates'>,
    drains: ReadonlyMap<number, readonly VolatileDrain[]>
): ObservedQueue[] {
    const transitions = new Map<number, QueueTransition[]>();
    function record(message: Message, signal: Signal): void {
        for (const { source, publisher, stage, atEpochMs, expiresAtMs, status } of message.server) {
            if (
                source !== 'rtc-signaling-queue' || publisher === undefined || expiresAtMs === undefined ||
                status !== 'ok' || (stage !== 'queued' && stage !== 'dequeued' && stage !== 'expired-unclaimed')
            ) {
                continue;
            }
            const samples = transitions.get(publisher) ?? [];
            samples.push({ atEpochMs, stage, signal, expiresAtMs });
            transitions.set(publisher, samples);
        }
    }
    for (const [candidateIndex, candidate] of iceCandidates.entries()) {
        record(candidate, { signalType: 'IceCandidate', candidateIndex });
    }
    for (const [negotiationIndex, { offer, answer }] of negotiations.entries()) {
        for (const [messageIndex, message] of offer.messages.entries()) {
            record(message, { signalType: 'Offer', negotiationIndex, messageIndex });
        }
        for (const [messageIndex, message] of answer.messages.entries()) {
            record(message, { signalType: 'Answer', negotiationIndex, messageIndex });
        }
    }
    return Array.from(
        transitions,
        ([publisher, samples]) => summarizePublisher(publisher, samples, drains.get(publisher))
    );
}

/** Drains are ordered by estimated start. Probes and failed batches are unobserved.
 * Elapsed busy time counts the union. Phase totals sum recorded work across batches. */
function summarizeWorker(drains: readonly VolatileDrain[]) {
    if (!drains.length) {
        return null;
    }
    const result = {
        batches: drains.length,
        busyMs: measureBusy(drains, -Infinity, Infinity),
        selectionMs: 0,
        claimMs: 0,
        runMs: 0,
        releaseMs: 0,
        claimed: 0,
        completed: 0,
        rescheduled: 0,
        rejected: 0,
        signalDispatches: 0,
        otherDispatches: 0,
        peakDeferred: 0,
        peakQueueWaitMs: 0,
        maxBatchMs: 0
    };
    for (const { details, durationMs } of drains) {
        result.selectionMs += details.selectionDurationMs;
        result.claimMs += details.claimDurationMs;
        result.runMs += details.runDurationMs;
        result.releaseMs += details.releaseDurationMs;
        result.claimed += details.claimedCount;
        result.completed += details.completedCount;
        result.rescheduled += details.rescheduledCount;
        result.rejected += details.rejectedCount;
        result.signalDispatches += details.signalDispatches;
        result.otherDispatches += details.otherDispatches;
        result.peakDeferred = Math.max(result.peakDeferred, details.deferredCount);
        result.peakQueueWaitMs = Math.max(result.peakQueueWaitMs, details.queueWaitMs);
        result.maxBatchMs = Math.max(result.maxBatchMs, durationMs);
    }
    return result;
}

function measureBusy(drains: readonly VolatileDrain[], from: number, until: number): number {
    let busyMs = 0;
    let cursor = from;
    for (const { atEpochMs, durationMs } of drains) {
        const start = atEpochMs - durationMs;
        if (start >= until) {
            break;
        }
        const end = Math.min(until, atEpochMs);
        busyMs += Math.max(0, end - Math.max(cursor, start));
        cursor = Math.max(cursor, end);
    }
    return busyMs;
}

function summarizePublisher(
    publisher: number,
    samples: QueueTransition[],
    drains: readonly VolatileDrain[] = []
): ObservedQueue {
    const outstanding = new Set<Signal>();
    const seconds = new Map<number, QueueSecond>();
    let unmatchedDequeues = 0;
    let peakOutstanding = 0;
    for (const sample of samples.sort((a, b) => a.atEpochMs - b.atEpochMs)) {
        const epochSecond = Math.floor(sample.atEpochMs / 1000);
        let dequeued = seconds.get(epochSecond)?.dequeued ?? 0;
        if (sample.stage === 'queued') {
            outstanding.add(sample.signal);
            peakOutstanding = Math.max(peakOutstanding, outstanding.size);
        }
        else if (sample.stage === 'expired-unclaimed') {
            outstanding.delete(sample.signal);
        }
        else {
            dequeued++;
            if (!outstanding.delete(sample.signal)) {
                unmatchedDequeues++;
            }
        }
        seconds.set(epochSecond, { epochSecond, dequeued, outstanding: outstanding.size });
    }
    // The closed drain projection has no batch id. Indistinguishable rows count once.
    const batches = Array.from(new Map(drains.map((row) => [JSON.stringify(row), row])).values());
    batches.sort((a, b) => (a.atEpochMs - a.durationMs) - (b.atEpochMs - b.durationMs));
    const expiredUnclaimed: QueueResidence[] = [];
    let unmeasuredExpirations = 0;
    for (const events of Map.groupBy(samples, (sample) => sample.signal).values()) {
        const expiry = events.find((event) => event.stage === 'expired-unclaimed');
        if (!expiry) {
            continue;
        }
        const enqueue = events[0];
        const end = expiry.expiresAtMs;
        if (
            enqueue.stage !== 'queued' || enqueue.atEpochMs >= end ||
            !events.every((event) =>
                event.expiresAtMs === end &&
                (event.stage === 'queued'
                    ? event.atEpochMs === enqueue.atEpochMs
                    : event.stage === 'expired-unclaimed' && event.atEpochMs >= end)
            )
        ) {
            unmeasuredExpirations++;
            continue;
        }
        expiredUnclaimed.push(measureResidence(enqueue, batches));
    }
    return {
        publisher,
        worker: summarizeWorker(batches),
        peakOutstanding,
        unmatchedDequeues,
        seconds: [...seconds.values()],
        expiredUnclaimed,
        unmeasuredExpirations
    };
}

// Drain completion minus duration estimates its start. Uncovered time may include probes or
// failed batches. Counts and phase totals have no internal timestamps, so never prorate them.
function measureResidence(
    { signal, atEpochMs: queuedAtMs, expiresAtMs }: QueueTransition,
    batches: readonly VolatileDrain[]
): QueueResidence {
    const busyMs = measureBusy(batches, queuedAtMs, expiresAtMs);
    const complete = batches.filter(({ atEpochMs, durationMs }) =>
        atEpochMs - durationMs >= queuedAtMs && atEpochMs <= expiresAtMs
    );
    const residenceMs = expiresAtMs - queuedAtMs;
    return {
        signal,
        queuedAtMs,
        expiresAtMs,
        residenceMs,
        busyMs,
        uncoveredMs: residenceMs - busyMs,
        completeBatches: summarizeWorker(complete)
    };
}
