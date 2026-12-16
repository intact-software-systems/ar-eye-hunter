import type { decodeVolatileDrain } from './decode-rtc-timing.ts';
import type { Message, ServerJoin } from './join-rtc-api-timing.ts';

type VolatileDrain = NonNullable<ReturnType<typeof decodeVolatileDrain>>;

interface QueueTransition {
    readonly atEpochMs: number;
    readonly stage: string;
    readonly message: Message;
}
interface QueueSecond {
    readonly epochSecond: number;
    readonly dequeued: number;
    readonly outstanding: number;
}
export interface ObservedQueue {
    readonly publisher: number;
    readonly worker: ReturnType<typeof summarizeWorker>;
    readonly peakOutstanding: number;
    readonly unmatchedDequeues: number;
    readonly seconds: readonly QueueSecond[];
}

/** Observed run messages only, never total broker depth. Missing journal rows can bias either direction. */
export function computeObservedQueue(
    joins: ReadonlyMap<string, ServerJoin | null>,
    drains: ReadonlyMap<number, readonly VolatileDrain[]>
): ObservedQueue[] {
    const transitions = new Map<number, QueueTransition[]>();
    for (const entry of joins.values()) {
        if (!entry) {
            continue;
        }
        for (const event of entry.message.server) {
            if (
                event.source !== 'rtc-signaling-queue' || event.publisher === undefined ||
                (event.stage !== 'queued' && event.stage !== 'dequeued' && event.stage !== 'expired-unclaimed')
            ) {
                continue;
            }
            const samples = transitions.get(event.publisher) ?? [];
            samples.push({ atEpochMs: event.atEpochMs, stage: event.stage, message: entry.message });
            transitions.set(event.publisher, samples);
        }
    }
    return Array.from(
        transitions,
        ([publisher, samples]) => summarizePublisher(publisher, samples, drains.get(publisher))
    );
}

/** Completed nonempty drains over this replica's entire journal, including work unrelated to signaling.
 * Busy time is elapsed batch work, not CPU time. Probe reads and failed batches are unobserved. */
function summarizeWorker(drains: readonly VolatileDrain[] | undefined) {
    if (!drains) {
        return null;
    }
    const result = {
        batches: drains.length,
        busyMs: 0,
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
        result.busyMs += durationMs;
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

function summarizePublisher(
    publisher: number,
    samples: QueueTransition[],
    drains: readonly VolatileDrain[] | undefined
): ObservedQueue {
    const outstanding = new Set<Message>();
    const seconds = new Map<number, QueueSecond>();
    let unmatchedDequeues = 0;
    let peakOutstanding = 0;
    for (const sample of samples.sort((a, b) => a.atEpochMs - b.atEpochMs)) {
        const epochSecond = Math.floor(sample.atEpochMs / 1000);
        let dequeued = seconds.get(epochSecond)?.dequeued ?? 0;
        if (sample.stage === 'queued') {
            outstanding.add(sample.message);
            peakOutstanding = Math.max(peakOutstanding, outstanding.size);
        }
        else if (sample.stage === 'expired-unclaimed') {
            outstanding.delete(sample.message);
        }
        else {
            dequeued++;
            if (!outstanding.delete(sample.message)) {
                unmatchedDequeues++;
            }
        }
        seconds.set(epochSecond, { epochSecond, dequeued, outstanding: outstanding.size });
    }
    return {
        publisher,
        worker: summarizeWorker(drains),
        peakOutstanding,
        unmatchedDequeues,
        seconds: [...seconds.values()]
    };
}
