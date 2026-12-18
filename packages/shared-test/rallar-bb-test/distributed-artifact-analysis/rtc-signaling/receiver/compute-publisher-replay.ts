import type { ObservedQueue } from '../compute-observed-queue.ts';
import type { RtcSignalingTrace } from '../compute-rtc-signaling-trace.ts';
import { unique } from '../rtc-answer-timing.ts';

interface Work {
    readonly kind: 'Offer' | 'Answer' | 'IceCandidate';
    readonly start: number;
    readonly end: number;
    readonly completed: boolean;
    readonly preSend: number | null;
    readonly response: number | null;
    readonly completion: number | null;
}
interface Phases {
    readonly handlerMs: number;
    readonly measured: number;
    readonly preSendMs: number;
    readonly responseMs: number;
    readonly completionMs: number;
}
interface BurstStarts {
    readonly baseline: number;
    readonly withoutPreSend: number;
    readonly withoutResponse: number;
}
interface WindowReport {
    readonly complete: number;
    readonly successful: number;
    readonly durationMs: number;
    readonly completedPerSecond: number | null;
    readonly phases: Phases;
    readonly replay: BurstStarts | null;
}
interface PublisherReport extends WindowReport {
    readonly publisher: number;
    readonly dispatches: number;
    readonly expiredUnclaimed: number;
    readonly unmeasuredExpirations: number;
    readonly mix: Readonly<Record<Work['kind'], number>>;
    readonly expiryWindows: readonly WindowReport[];
}

function readMessage(trace: RtcSignalingTrace, signal: ObservedQueue['dispatches'][number]['signal']) {
    return signal.signalType === 'IceCandidate'
        ? trace.iceCandidates[signal.candidateIndex]
        : trace.negotiations[signal.negotiationIndex][signal.signalType === 'Offer' ? 'offer' : 'answer']
            .messages[signal.messageIndex];
}

function readWork(trace: RtcSignalingTrace): (row: ObservedQueue['dispatches'][number]) => Work {
    const groups = Map.groupBy(
        trace.observedQueue.flatMap((queue) => queue.dispatches),
        (row) => readMessage(trace, row.signal)
    );
    return (row: ObservedQueue['dispatches'][number]): Work => {
        const { signal, startedAtEpochMs: start, returnedAtEpochMs: end } = row;
        const message = readMessage(trace, signal);
        const candidate = unique(
            message.server.filter((event) =>
                event.source === 'rtc-signaling-relay' && event.atEpochMs >= start && event.atEpochMs <= end
            )
        );
        const relay = candidate &&
                unique(
                        (groups.get(message) ?? []).filter((other) =>
                            other.startedAtEpochMs <= candidate.atEpochMs &&
                            other.returnedAtEpochMs >= candidate.atEpochMs
                        )
                    ) === row
            ? candidate
            : null;
        return {
            kind: signal.signalType,
            start,
            end,
            completed: row.status === 'ok',
            preSend: relay?.queryPreSendMs ?? null,
            response: relay?.queryResponseMs ?? null,
            completion: relay?.queryCompletionMs ?? null
        };
    };
}

function total(rows: readonly Work[]): Phases {
    let handlerMs = 0, measured = 0, preSendMs = 0, responseMs = 0, completionMs = 0;
    for (const row of rows) {
        handlerMs += row.end - row.start;
        if (row.preSend === null || row.response === null || row.completion === null) {
            continue;
        }
        measured++;
        preSendMs += row.preSend;
        responseMs += row.response;
        completionMs += row.completion;
    }
    return { handlerMs, measured, preSendMs, responseMs, completionMs };
}

// Sensitivity model only. The reference burst (441 outstanding, 126/113/239 dispatched)
// motivates 110 cycles of 1 offer, 1 answer and 2 ICE. No inter-batch overhead or arrivals.
// Use successful handler means, retaining missing query observations at full cost.
function simulateStarts(rows: readonly Work[]): BurstStarts | null {
    const { Offer, Answer, IceCandidate } = Object.groupBy(rows, (row) => row.kind);
    if (!Offer || !Answer || !IceCandidate) {
        return null;
    }
    function costs(group: Work[]) {
        const { handlerMs, preSendMs, responseMs } = total(group);
        return {
            baseline: handlerMs / group.length,
            withoutPreSend: Math.max(0, handlerMs - preSendMs) / group.length,
            withoutResponse: Math.max(0, handlerMs - responseMs) / group.length
        };
    }
    const ice = costs(IceCandidate);
    const cycle = [costs(Offer), costs(Answer), ice, ice];
    function starts(mode: keyof BurstStarts) {
        let elapsed = 0;
        for (let i = 0; i < 440; i++) {
            if (elapsed >= 30000) {
                return i;
            }
            elapsed += cycle[i % cycle.length][mode];
        }
        return 440;
    }
    return {
        baseline: starts('baseline'),
        withoutPreSend: starts('withoutPreSend'),
        withoutResponse: starts('withoutResponse')
    };
}

function summarize(rows: readonly Work[], durationMs: number, observed: boolean): WindowReport {
    const successful = rows.filter((row) => row.completed);
    return {
        complete: rows.length,
        successful: successful.length,
        durationMs,
        completedPerSecond: observed && durationMs > 0 ? successful.length * 1000 / durationMs : null,
        phases: total(rows),
        replay: simulateStarts(successful)
    };
}

// Windows can overlap. Restrict phase sums to whole dispatches instead of prorating
// partial handler observations. Preserve ordering against observedQueue for drill-down.
export function computePublisherReplay(trace: RtcSignalingTrace): PublisherReport[] {
    const measure = readWork(trace);
    return trace.observedQueue.map((queue) => {
        const rows = queue.dispatches.map(measure);
        const mix = { Offer: 0, Answer: 0, IceCandidate: 0 };
        let last = 0;
        for (const row of rows) {
            mix[row.kind]++;
            last = Math.max(last, row.end);
        }
        const expiryWindows = queue.expiredUnclaimed.map((window) =>
            summarize(
                rows.filter((row) => row.start >= window.queuedAtMs && row.end <= window.expiresAtMs),
                window.residenceMs,
                rows.length > 0
            )
        );
        return {
            publisher: queue.publisher,
            dispatches: rows.length,
            expiredUnclaimed: expiryWindows.length,
            unmeasuredExpirations: queue.unmeasuredExpirations,
            mix,
            expiryWindows,
            ...summarize(rows, last - (rows[0]?.start ?? 0), rows.length > 0)
        };
    });
}
