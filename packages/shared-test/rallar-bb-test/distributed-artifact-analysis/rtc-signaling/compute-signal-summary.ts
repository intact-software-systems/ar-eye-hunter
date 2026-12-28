import { computeDurationSummary, type DurationSummary } from '../mixed-rtc/timing/compute-duration-summary.ts';
import type { TracedMessage } from './join-rtc-api-timing.ts';

/** The local sends of a signal type, by the queries each issued. */
export interface LocalSendSummary {
    readonly attempts: number;
    /**
     * How many local sends had a room read of each query count (D1256): one, or two when the room's row changed since
     * the kept snapshot. `0` counts those with no observed query: a room read of the last second answered for them
     * (D1278), or the server did not time its queries.
     */
    readonly byRoomReadQueryCount: Readonly<Record<string, number>>;
    /** Local sends that issued a query beside the room read: the session route is decided without one (D1254). */
    readonly withQueriesBesideRoomRead: number;
}

export interface SignalSummary {
    readonly messages: number;
    readonly outcomes: Readonly<Record<string, number>>;
    /** Of every signal a client's own API process tried to deliver, whichever way it went. */
    readonly relayDurationMs: DurationSummary;
    /** Of those among them that the process wrote to a socket of its own. */
    readonly socketSendMs: DurationSummary;
    readonly localSends: number;
}

/** Count logical envelopes once. Timing distributions include each measured attempt on its server's clock. */
export function computeSignalSummary(messages: readonly TracedMessage[]): SignalSummary {
    const outcomes = new Map<string, number>();
    const relays: number[] = [];
    const socketSends: number[] = [];
    let localSends = 0;
    for (const message of messages) {
        outcomes.set(message.outcome, (outcomes.get(message.outcome) ?? 0) + 1);
        for (const { source, stage, durationMs, socketSendMs } of message.server) {
            if (
                source !== 'rtc-signaling-relay' || stage === 'expired-before-dispatch' || durationMs === undefined
            ) {
                continue;
            }
            relays.push(durationMs);
            if (socketSendMs !== undefined) {
                socketSends.push(socketSendMs);
            }
            localSends += stage === 'local-send' ? 1 : 0;
        }
    }
    return {
        messages: messages.length,
        outcomes: Object.fromEntries(outcomes),
        relayDurationMs: computeDurationSummary(relays),
        socketSendMs: computeDurationSummary(socketSends),
        localSends
    };
}
