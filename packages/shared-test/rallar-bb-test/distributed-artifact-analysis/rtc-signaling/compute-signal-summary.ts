import { computeDurationSummary, type DurationSummary } from '../mixed-rtc/timing/compute-duration-summary.ts';
import type { TracedMessage } from './join-rtc-api-timing.ts';

export interface SignalSummary {
    readonly messages: number;
    readonly outcomes: Readonly<Record<string, number>>;
    /** Of every signal a client's own API process tried to deliver, whichever way it went. */
    readonly relayDurationMs: DurationSummary;
    /** Of those among them that the process wrote to a socket of its own. */
    readonly localSendMs: DurationSummary;
}

/** Count logical envelopes once. Timing distributions include each measured attempt on its server's clock. */
export function computeSignalSummary(messages: readonly TracedMessage[]): SignalSummary {
    const outcomes = new Map<string, number>();
    const relays: number[] = [];
    const localSends: number[] = [];
    for (const message of messages) {
        outcomes.set(message.outcome, (outcomes.get(message.outcome) ?? 0) + 1);
        for (const { source, stage, durationMs } of message.server) {
            if (
                source !== 'rtc-signaling-relay' || stage === 'expired-before-dispatch' || durationMs === undefined
            ) {
                continue;
            }
            relays.push(durationMs);
            if (stage === 'local-send') {
                localSends.push(durationMs);
            }
        }
    }
    return {
        messages: messages.length,
        outcomes: Object.fromEntries(outcomes),
        relayDurationMs: computeDurationSummary(relays),
        localSendMs: computeDurationSummary(localSends)
    };
}
