import type { Message, ServerJoin } from './join-rtc-api-timing.ts';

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
    readonly peakOutstanding: number;
    readonly unmatchedDequeues: number;
    readonly seconds: readonly QueueSecond[];
}

/** Observed run messages only, never total broker depth. Missing journal rows can bias either direction. */
export function computeObservedQueue(joins: ReadonlyMap<string, ServerJoin | null>): ObservedQueue[] {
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
    return Array.from(transitions, ([publisher, samples]) => summarizePublisher(publisher, samples));
}

function summarizePublisher(publisher: number, samples: QueueTransition[]): ObservedQueue {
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
    return { publisher, peakOutstanding, unmatchedDequeues, seconds: [...seconds.values()] };
}
