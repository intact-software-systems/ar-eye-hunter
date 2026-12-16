import type { ApiJsonObject, ApiJsonValue } from '../../../../shared/api/api-json-value.ts';

import { computeDurationSummary, type DurationSummary } from '../mixed-rtc/timing/compute-duration-summary.ts';
import {
    decodeRtcPoolObservation,
    queryPhaseKey,
    type Lease,
    type QueryDispatch
} from './decode-rtc-pool-observation.ts';
import {
    decodeEventLoopLagSample,
    decodeRtcTiming,
    decodeVolatileDrain,
    type VolatileDrain
} from './decode-rtc-timing.ts';

export interface RtcPoolPressure {
    readonly overall: PressureWindow;
    readonly longestBatch: (PressureWindow & { readonly durationMs: number; }) | null;
}

interface Relay {
    readonly key: string;
    readonly at: number;
    readonly earliestCompletion: number;
    readonly preSend: number;
    readonly response: number;
}

interface Sample {
    readonly at: number;
    readonly ms: number;
}

interface Observations {
    readonly leases: Lease[];
    readonly lag: Sample[];
    readonly relays: Map<string, Relay[]>;
    readonly queries: Map<string, QueryDispatch | null>;
}

interface PressureWindow {
    readonly measured: number;
    readonly correlated: number;
    readonly preSendMs: number;
    readonly responseMs: number;
    readonly deferredMs: number;
    readonly deferredWithWaitMs: number;
    readonly waitObserved: number;
    readonly fullyLeased: number;
    readonly fullyLeasedDeferredMs: number;
    readonly peakWaiting: number;
    readonly transactionLeases: number;
    readonly reserveLeases: number;
    readonly leaseWaitMs: DurationSummary;
    readonly eventLoopMaxLagMs: DurationSummary;
}

// A single local API per call. Exact driver phase triples are evidence only if unique on both sides.
export function computeRtcPoolPressure(
    timings: Iterable<ApiJsonObject>,
    pool: Iterable<ApiJsonValue>
): RtcPoolPressure {
    const observations: Observations = { leases: [], lag: [], relays: new Map(), queries: new Map() };
    let longest: VolatileDrain | undefined;
    for (const row of timings) {
        const drain = decodeVolatileDrain(row);
        if (drain && drain.details.signalDispatches > 0 && (!longest || drain.durationMs > longest.durationMs)) {
            longest = drain;
        }
        const lag = decodeEventLoopLagSample(row);
        if (lag) {
            observations.lag.push({ at: lag.atEpochMs, ms: lag.details.maxLagMs });
        }
        const relay = decodeRtcTiming(row);
        if (relay?.component !== 'rtc-signaling-relay' || relay.details.queryCount !== 1) {
            continue;
        }
        const { queryPreSendMs, queryResponseMs, queryCompletionMs } = relay.details;
        if (queryPreSendMs === undefined || queryResponseMs === undefined || queryCompletionMs === undefined) {
            continue;
        }
        const key = queryPhaseKey(queryPreSendMs, queryResponseMs, queryCompletionMs);
        const group = observations.relays.get(key) ?? [];
        // The driver uses a fractional clock, while both wall-clock observations truncate to milliseconds.
        const elapsed = Math.floor(queryPreSendMs + queryResponseMs + queryCompletionMs);
        group.push({
            key,
            at: relay.atEpochMs,
            earliestCompletion: relay.atEpochMs - relay.durationMs + elapsed,
            preSend: queryPreSendMs,
            response: queryResponseMs
        });
        observations.relays.set(key, group);
    }
    for (const row of pool) {
        const sample = decodeRtcPoolObservation(row);
        if (!sample) {
            continue;
        }
        if (!('key' in sample)) {
            observations.leases.push(sample);
        }
        else if (observations.relays.has(sample.key)) {
            observations.queries.set(
                sample.key,
                sample.kind === 'invalid-dispatch' || observations.queries.has(sample.key) ? null : sample
            );
        }
    }
    return {
        overall: summarize(observations),
        longestBatch: longest ? { durationMs: longest.durationMs, ...summarize(observations, longest) } : null
    };
}

// Completion timestamps select a window, not causal membership in the batch.
// Deferral spans synchronous dispatch return to driver send and can include event-loop delay.
function summarize(observations: Observations, batch?: VolatileDrain): PressureWindow {
    const within = (at: number) => !batch || (at > batch.atEpochMs - batch.durationMs && at <= batch.atEpochMs);
    const totals = {
        measured: 0,
        correlated: 0,
        preSendMs: 0,
        responseMs: 0,
        deferredMs: 0,
        deferredWithWaitMs: 0,
        waitObserved: 0,
        fullyLeased: 0,
        fullyLeasedDeferredMs: 0,
        peakWaiting: 0
    };
    for (const group of observations.relays.values()) {
        for (const relay of group) {
            if (!within(relay.at)) {
                continue;
            }
            totals.measured++;
            totals.preSendMs += relay.preSend;
            totals.responseMs += relay.response;
            const row = observations.queries.get(relay.key);
            if (!row || group.length !== 1 || row.at < relay.earliestCompletion || row.at > relay.at) {
                continue;
            }
            const { deferredMs, wait } = row;
            totals.correlated++;
            if (deferredMs === null) {
                continue;
            }
            totals.deferredMs += deferredMs;
            if (!wait) {
                continue;
            }
            totals.waitObserved++;
            totals.deferredWithWaitMs += deferredMs;
            totals.peakWaiting = Math.max(totals.peakWaiting, wait.waiting);
            if (wait.fullyLeased) {
                totals.fullyLeased++;
                totals.fullyLeasedDeferredMs += deferredMs;
            }
        }
    }
    const leases = observations.leases.filter(({ at }) => within(at));
    return {
        ...totals,
        transactionLeases: leases.filter(({ kind }) => kind === 'transaction').length,
        reserveLeases: leases.filter(({ kind }) => kind === 'reserve').length,
        leaseWaitMs: computeDurationSummary(leases.map(({ ms }) => ms)),
        eventLoopMaxLagMs: computeDurationSummary(observations.lag.filter(({ at }) => within(at)).map(({ ms }) => ms))
    };
}
