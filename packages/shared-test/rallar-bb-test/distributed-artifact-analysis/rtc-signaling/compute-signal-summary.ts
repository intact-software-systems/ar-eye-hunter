import { computeDurationSummary, type DurationSummary } from '../mixed-rtc/timing/compute-duration-summary.ts';
import type { RtcRelayPhases } from './decode-rtc-timing.ts';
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
    readonly dequeueAgeMs: DurationSummary;
    readonly relayDurationMs: DurationSummary;
    readonly socketSendMs: DurationSummary;
    readonly publicationMs: DurationSummary;
    readonly localSends: LocalSendSummary;
    /** The time from asking to completion of the queries of each relay attempt's room read. */
    readonly roomReadMs: DurationSummary;
    /**
     * Query durations are totals per relay attempt, without its room read. Missing query evidence has no implied
     * count.
     */
    readonly queryCount: number | null;
    readonly queryPreSendMs: DurationSummary;
    readonly queryResponseMs: DurationSummary;
    readonly queryCompletionMs: DurationSummary;
}

/** Count logical envelopes once. Timing distributions include each measured attempt on its server's clock. */
export function computeSignalSummary(messages: readonly TracedMessage[]): SignalSummary {
    const outcomes = new Map<string, number>();
    const dequeues: number[] = [];
    const relays: number[] = [];
    const phases: RtcRelayPhases[] = [];
    let queryCount = 0;
    const localSends: RtcRelayPhases[] = [];
    for (const message of messages) {
        outcomes.set(message.outcome, (outcomes.get(message.outcome) ?? 0) + 1);
        for (const event of message.server) {
            if (event.stage === 'dequeued' && event.queueAgeMs !== undefined) {
                dequeues.push(event.queueAgeMs);
            }
            if (
                event.source !== 'rtc-signaling-relay' || event.stage === 'expired-before-dispatch' ||
                event.durationMs === undefined
            ) {
                continue;
            }
            relays.push(event.durationMs);
            phases.push(event);
            queryCount += event.queryCount ?? 0;
            if (event.stage === 'local-send') {
                localSends.push(event);
            }
        }
    }
    return {
        messages: messages.length,
        outcomes: Object.fromEntries(outcomes),
        dequeueAgeMs: computeDurationSummary(dequeues),
        relayDurationMs: computeDurationSummary(relays),
        socketSendMs: computePhaseSummary(phases, 'socketSendMs'),
        publicationMs: computePhaseSummary(phases, 'publicationMs'),
        localSends: computeLocalSendSummary(localSends),
        roomReadMs: computePhaseSummary(phases, 'roomReadMs'),
        queryCount: queryCount || null,
        queryPreSendMs: computePhaseSummary(phases, 'queryPreSendMs'),
        queryResponseMs: computePhaseSummary(phases, 'queryResponseMs'),
        queryCompletionMs: computePhaseSummary(phases, 'queryCompletionMs')
    };
}

function computeLocalSendSummary(localSends: readonly RtcRelayPhases[]): LocalSendSummary {
    const byRoomReadQueryCount: Record<string, number> = {};
    let withQueriesBesideRoomRead = 0;
    for (const { queryCount, roomReadQueryCount = 0 } of localSends) {
        byRoomReadQueryCount[roomReadQueryCount] = (byRoomReadQueryCount[roomReadQueryCount] ?? 0) + 1;
        if (queryCount !== undefined) {
            withQueriesBesideRoomRead++;
        }
    }
    return { attempts: localSends.length, byRoomReadQueryCount, withQueriesBesideRoomRead };
}

function computePhaseSummary(
    attempts: readonly RtcRelayPhases[],
    phase: Exclude<keyof RtcRelayPhases, 'queryCount' | 'roomReadQueryCount'>
): DurationSummary {
    const measured: number[] = [];
    for (const attempt of attempts) {
        const durationMs = attempt[phase];
        if (durationMs !== undefined) {
            measured.push(durationMs);
        }
    }
    return computeDurationSummary(measured);
}
