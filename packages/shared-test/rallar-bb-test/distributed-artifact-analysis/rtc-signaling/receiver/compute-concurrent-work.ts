import type { ApiJsonObject, ApiJsonValue } from '../../../../../shared/api/api-json-value.ts';
import { computeDurationSummary, type DurationSummary } from '../../mixed-rtc/timing/compute-duration-summary.ts';
import { decodeRtcPoolObservation } from '../decode-rtc-pool-observation.ts';
import { decodeEventLoopLagSample } from '../decode-rtc-timing.ts';

export interface ReplicaJournals {
    readonly firstCleanupAtEpochMs: number | null;
    readonly timings: readonly ApiJsonObject[];
    readonly pool: readonly ApiJsonValue[];
}

export interface ConcurrentWork {
    readonly eventLoopMaxLagMs: DurationSummary;
    readonly transactionWaitMs: DurationSummary;
}

// These are concurrent observations on this replica, not a join to individual requests.
export function computeConcurrentWork(
    input: ReplicaJournals,
    first: number | null
): ConcurrentWork {
    const end = input.firstCleanupAtEpochMs;
    const waits: number[] = [];
    const lag: number[] = [];
    if (first !== null && end !== null) {
        for (const row of input.pool) {
            const lease = decodeRtcPoolObservation(row);
            if (lease?.kind === 'transaction' && lease.at >= first && lease.at < end) {
                waits.push(lease.ms);
            }
        }
        for (const row of input.timings) {
            const sample = decodeEventLoopLagSample(row);
            if (sample && sample.atEpochMs - sample.durationMs >= first && sample.atEpochMs < end) {
                lag.push(sample.details.maxLagMs);
            }
        }
    }
    return { transactionWaitMs: computeDurationSummary(waits), eventLoopMaxLagMs: computeDurationSummary(lag) };
}
