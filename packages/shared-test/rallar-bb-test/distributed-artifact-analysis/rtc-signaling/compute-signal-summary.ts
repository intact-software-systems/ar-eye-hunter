import { computeDurationSummary, type DurationSummary } from '../mixed-rtc/timing/compute-duration-summary.ts';
import type { RtcRelayPhases } from './decode-rtc-timing.ts';
import type { TracedMessage } from './join-rtc-api-timing.ts';

export interface SignalSummary {
    readonly messages: number;
    readonly outcomes: Readonly<Record<string, number>>;
    readonly dequeueAgeMs: DurationSummary;
    readonly relayDurationMs: DurationSummary;
    readonly socketSendMs: DurationSummary;
    readonly currentnessMs: DurationSummary;
    readonly publicationMs: DurationSummary;
    /** Count every successful local send, attributing queries only to observed currentness checks. */
    readonly localGenerationReads: {
        readonly attempts: number;
        readonly byQueryCount: Readonly<Record<number, number>>;
    };
    /** Query durations are totals per relay attempt. Missing query evidence has no implied count. */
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
    let localChecks = 0;
    const byQueryCount = new Map<number, number>();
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
            if (event.stage === 'local-send' && event.status === 'ok') {
                localChecks++;
                if (event.currentnessMs !== undefined && event.queryCount !== undefined) {
                    byQueryCount.set(event.queryCount, (byQueryCount.get(event.queryCount) ?? 0) + 1);
                }
            }
        }
    }
    return {
        messages: messages.length,
        outcomes: Object.fromEntries(outcomes),
        dequeueAgeMs: computeDurationSummary(dequeues),
        relayDurationMs: computeDurationSummary(relays),
        socketSendMs: computePhaseSummary(phases, 'socketSendMs'),
        currentnessMs: computePhaseSummary(phases, 'currentnessMs'),
        publicationMs: computePhaseSummary(phases, 'publicationMs'),
        queryCount: queryCount || null,
        localGenerationReads: { attempts: localChecks, byQueryCount: Object.fromEntries(byQueryCount) },
        queryPreSendMs: computePhaseSummary(phases, 'queryPreSendMs'),
        queryResponseMs: computePhaseSummary(phases, 'queryResponseMs'),
        queryCompletionMs: computePhaseSummary(phases, 'queryCompletionMs')
    };
}

function computePhaseSummary(
    attempts: readonly RtcRelayPhases[],
    phase: Exclude<keyof RtcRelayPhases, 'queryCount'>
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
