import { computeDurationSummary, type DurationSummary } from '../mixed-rtc/timing/compute-duration-summary.ts';
import type { TracedMessage } from './join-rtc-api-timing.ts';

export interface SignalSummary {
    readonly messages: number;
    readonly outcomes: Readonly<Record<string, number>>;
    readonly dequeueAgeMs: DurationSummary;
    readonly relayDurationMs: DurationSummary;
}

/** Count logical envelopes once. Timing distributions include each measured attempt on its server's clock. */
export function computeSignalSummary(messages: readonly TracedMessage[]): SignalSummary {
    const outcomes = new Map<string, number>();
    const dequeues: number[] = [];
    const relays: number[] = [];
    for (const message of messages) {
        outcomes.set(message.outcome, (outcomes.get(message.outcome) ?? 0) + 1);
        for (const event of message.server) {
            if (event.stage === 'dequeued' && event.queueAgeMs !== undefined) {
                dequeues.push(event.queueAgeMs);
            }
            if (
                event.source === 'rtc-signaling-relay' && event.stage !== 'expired-before-dispatch' &&
                event.durationMs !== undefined
            ) {
                relays.push(event.durationMs);
            }
        }
    }
    return {
        messages: messages.length,
        outcomes: Object.fromEntries(outcomes),
        dequeueAgeMs: computeDurationSummary(dequeues),
        relayDurationMs: computeDurationSummary(relays)
    };
}
