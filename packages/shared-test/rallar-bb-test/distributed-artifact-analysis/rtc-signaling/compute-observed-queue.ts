import type { RtcSignalingTrace } from './compute-rtc-signaling-trace.ts';
import type { RtcDispatchPhases, VolatileDrain } from './decode-rtc-timing.ts';
import type { Message } from './join-rtc-api-timing.ts';

export interface ObservedQueue {
    readonly publisher: number;
    readonly dispatches: readonly Dispatch[];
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

interface Dispatch extends RtcDispatchPhases {
    readonly signal: Signal;
    readonly status: string;
    readonly resumedAtEpochMs: number;
    /** Other unexpired signals awaiting dispatch, including work already reserved by the worker. */
    readonly pendingAtDequeue: number;
    readonly drainEndedAtEpochMs: number | null;
}

interface QueueResidence {
    readonly dispatchBusyMs: number;
    readonly handlerBusyMs: number;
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
    readonly queueSequence: number;
    readonly delivery: Message['server'][number] | undefined;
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
    for (const [candidateIndex, candidate] of iceCandidates.entries()) {
        recordTransitions(transitions, candidate, { signalType: 'IceCandidate', candidateIndex });
    }
    for (const [negotiationIndex, { offer, answer }] of negotiations.entries()) {
        offer.messages.forEach((message, messageIndex) =>
            recordTransitions(transitions, message, { signalType: 'Offer', negotiationIndex, messageIndex })
        );
        answer.messages.forEach((message, messageIndex) =>
            recordTransitions(transitions, message, { signalType: 'Answer', negotiationIndex, messageIndex })
        );
    }
    return Array.from(
        transitions,
        ([publisher, samples]) => summarizePublisher(publisher, samples, drains.get(publisher))
    );
}

function recordTransitions(transitions: Map<number, QueueTransition[]>, message: Message, signal: Signal): void {
    const deliveries = message.server.filter((row) => row.dispatch);
    for (const row of message.server) {
        const { source, publisher, stage, atEpochMs, expiresAtMs, queueSequence, status } = row;
        if (
            source !== 'rtc-signaling-queue' || queueSequence === undefined || publisher === undefined ||
            expiresAtMs === undefined ||
            status !== 'ok' || !['queued', 'dequeued', 'expired-unclaimed'].includes(stage)
        ) {
            continue;
        }
        const samples = transitions.get(publisher) ?? [];
        const delivery = stage === 'dequeued' ? matchDispatch(message, row, deliveries) : undefined;
        samples.push({ queueSequence, atEpochMs, stage, signal, expiresAtMs, delivery });
        transitions.set(publisher, samples);
    }
}

// A dispatch carries no publisher. Require a unique match in both directions, even on retries.
function matchDispatch(message: Message, dequeue: Message['server'][number], deliveries: Message['server']) {
    const candidates = deliveries.filter(({ dispatch }) =>
        dispatch && dispatch.startedAtEpochMs <= dequeue.atEpochMs && dequeue.atEpochMs <= dispatch.returnedAtEpochMs
    );
    const [delivery] = candidates;
    const start = delivery?.dispatch?.startedAtEpochMs;
    const end = delivery?.dispatch?.returnedAtEpochMs;
    if (candidates.length !== 1 || start === undefined || end === undefined) {
        return;
    }
    const claims = message.server.filter((row) =>
        row.source === 'rtc-signaling-queue' && row.stage === 'dequeued' && row.atEpochMs >= start &&
        row.atEpochMs <= end
    );
    return claims.length === 1 ? delivery : undefined;
}

/** Drains are ordered by estimated start. Probes and failed batches are unobserved.
 * Elapsed busy time counts the union. Phase totals sum recorded work across batches. */
function summarizeWorker(drains: readonly VolatileDrain[], dispatches: readonly Dispatch[]) {
    if (!drains.length) {
        return null;
    }
    // Keep the earliest estimated start on ties. Only uniquely contained dispatches
    // from this run have measured occupancy. The worker counts cover all its work.
    const longest = drains.reduce((a, b) => a.durationMs >= b.durationMs ? a : b);
    const start = longest.atEpochMs - longest.durationMs;
    const matched = dispatches.filter((row) =>
        row.drainEndedAtEpochMs === longest.atEpochMs && row.startedAtEpochMs >= start
    );
    return {
        batches: drains.length,
        busyMs: measureBusy(drains, -Infinity, Infinity),
        ...summarizeWork(drains),
        maxBatchMs: longest.durationMs,
        longestBatch: {
            endedAtEpochMs: longest.atEpochMs,
            durationMs: longest.durationMs,
            ...summarizeWork([longest]),
            matchedDispatches: matched.length,
            ...measureDispatchOccupancy(matched, start, longest.atEpochMs)
        }
    };
}

function summarizeWork(drains: readonly VolatileDrain[]) {
    const result = {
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
        peakQueueWaitMs: 0
    };
    for (const { details } of drains) {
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
    }
    return result;
}

export function measureBusy(
    drains: readonly { readonly atEpochMs: number; readonly durationMs: number; }[],
    from: number,
    until: number
): number {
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
    // The closed drain projection has no batch id. Indistinguishable rows count once.
    const batches = Array.from(new Map(drains.map((row) => [JSON.stringify(row), row])).values());
    batches.sort((a, b) => (a.atEpochMs - a.durationMs) - (b.atEpochMs - b.durationMs));
    samples.sort((a, b) => a.atEpochMs - b.atEpochMs || a.queueSequence - b.queueSequence);
    const backlog = computeBacklog(samples, batches);
    const expiredUnclaimed: QueueResidence[] = [];
    let unmeasuredExpirations = 0;
    for (const events of Map.groupBy(samples, (sample) => sample.signal).values()) {
        const expiry = events.find((event) => event.stage === 'expired-unclaimed');
        if (!expiry) {
            continue;
        }
        if (!isUnambiguousExpiry(events, expiry.expiresAtMs)) {
            unmeasuredExpirations++;
            continue;
        }
        expiredUnclaimed.push(measureResidence(events[0], batches, backlog.dispatches));
    }

    return {
        publisher,
        ...backlog,
        worker: summarizeWorker(batches, backlog.dispatches),
        expiredUnclaimed,
        unmeasuredExpirations
    };
}

function isUnambiguousExpiry(events: readonly QueueTransition[], end: number): boolean {
    const enqueue = events[0];
    return enqueue.stage === 'queued' && enqueue.atEpochMs < end &&
        events.every((event) =>
            event.expiresAtMs === end &&
            (event.stage === 'queued'
                ? event.atEpochMs === enqueue.atEpochMs
                : event.stage === 'expired-unclaimed' && event.atEpochMs >= end)
        );
}

function computeBacklog(
    samples: readonly QueueTransition[],
    batches: readonly VolatileDrain[]
): Pick<ObservedQueue, 'dispatches' | 'peakOutstanding' | 'unmatchedDequeues' | 'seconds'> {
    const dispatches: Dispatch[] = [];
    const outstanding = new Map<Signal, number>();
    const seconds = new Map<number, QueueSecond>();
    let unmatchedDequeues = 0;
    let peakOutstanding = 0;
    for (const sample of samples) {
        const epochSecond = Math.floor(sample.atEpochMs / 1000);
        let dequeued = seconds.get(epochSecond)?.dequeued ?? 0;
        if (sample.stage === 'queued') {
            outstanding.set(sample.signal, sample.expiresAtMs);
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
            const dispatch = toDispatch(sample, outstanding, batches);
            if (dispatch) {
                dispatches.push(dispatch);
            }
        }
        seconds.set(epochSecond, { epochSecond, dequeued, outstanding: outstanding.size });
    }
    dispatches.sort((a, b) => a.startedAtEpochMs - b.startedAtEpochMs);
    return { dispatches, peakOutstanding, unmatchedDequeues, seconds: [...seconds.values()] };
}

function toDispatch(
    sample: QueueTransition,
    outstanding: ReadonlyMap<Signal, number>,
    batches: readonly VolatileDrain[]
): Dispatch | undefined {
    const { delivery } = sample;
    if (!delivery?.dispatch) {
        return;
    }
    const { startedAtEpochMs } = delivery.dispatch;
    const containing = batches.filter((batch) =>
        batch.atEpochMs - batch.durationMs <= startedAtEpochMs && batch.atEpochMs >= delivery.atEpochMs
    );
    return {
        ...delivery.dispatch,
        signal: sample.signal,
        status: delivery.status,
        resumedAtEpochMs: delivery.atEpochMs,
        pendingAtDequeue: [...outstanding.values()].filter((end) => end > sample.atEpochMs).length,
        drainEndedAtEpochMs: containing.length === 1 ? containing[0].atEpochMs : null
    };
}

// Drain completion minus duration estimates its start. Uncovered time may include probes or
// failed batches. Counts and phase totals have no internal timestamps, so never prorate them.
function measureResidence(
    { signal, atEpochMs: queuedAtMs, expiresAtMs }: QueueTransition,
    batches: readonly VolatileDrain[],
    dispatches: readonly Dispatch[]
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
        ...measureDispatchOccupancy(dispatches, queuedAtMs, expiresAtMs),
        busyMs,
        uncoveredMs: residenceMs - busyMs,
        completeBatches: summarizeWorker(complete, dispatches)
    };
}

function measureDispatchOccupancy(dispatches: readonly Dispatch[], from: number, until: number) {
    function occupied(end: 'resumedAtEpochMs' | 'returnedAtEpochMs'): number {
        const intervals = dispatches.map((row) => ({
            atEpochMs: row[end],
            durationMs: row[end] - row.startedAtEpochMs
        }));
        return measureBusy(intervals, from, until);
    }
    return { dispatchBusyMs: occupied('resumedAtEpochMs'), handlerBusyMs: occupied('returnedAtEpochMs') };
}
