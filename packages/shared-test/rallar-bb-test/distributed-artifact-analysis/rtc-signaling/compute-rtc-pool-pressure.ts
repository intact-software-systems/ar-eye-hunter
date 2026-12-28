import type { ApiJsonObject, ApiJsonValue } from '../../../../shared/api/api-json-value.ts';

import { computeDurationSummary, type DurationSummary } from '../mixed-rtc/timing/compute-duration-summary.ts';
import { decodePoolLease } from './decode-pool-lease.ts';
import { decodeEventLoopLagSample } from './decode-rtc-timing.ts';

export interface RtcPoolPressure {
    readonly transactionLeases: number;
    readonly reserveLeases: number;
    readonly leaseWaitMs: DurationSummary;
    readonly eventLoopMaxLagMs: DurationSummary;
}

/** How long the work of one API process waited for a database connection, and its event loop for a turn. */
export function computeRtcPoolPressure(
    timings: Iterable<ApiJsonObject>,
    pool: Iterable<ApiJsonValue>
): RtcPoolPressure {
    const leases = Array.from(pool, decodePoolLease).filter((lease) => lease !== undefined);
    const lags = Array.from(timings, decodeEventLoopLagSample).filter((sample) => sample !== undefined);
    return {
        transactionLeases: leases.filter(({ kind }) => kind === 'transaction').length,
        reserveLeases: leases.filter(({ kind }) => kind === 'reserve').length,
        leaseWaitMs: computeDurationSummary(leases.map(({ ms }) => ms)),
        eventLoopMaxLagMs: computeDurationSummary(lags.map(({ details }) => details.maxLagMs))
    };
}
