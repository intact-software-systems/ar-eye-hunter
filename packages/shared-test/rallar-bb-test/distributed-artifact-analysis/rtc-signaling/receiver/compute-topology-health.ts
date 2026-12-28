import {
    isApiJsonObject,
    type ApiJsonObject,
    type ApiJsonValue
} from '../../../../../shared/api/api-json-value.ts';

import {
    isNonnegativeInteger,
    isNonnegativeNumber
} from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { computeDurationSummary, type DurationSummary } from '../../mixed-rtc/timing/compute-duration-summary.ts';

import { computeLeaseTimeline } from './lease/compute-lease-timeline.ts';
import type { RenewalAttempt } from './lease/compute-renewal-attempt.ts';

interface HealthInput {
    readonly events: readonly ApiJsonValue[];
    readonly pool: readonly ApiJsonValue[];
    readonly timings: readonly ApiJsonValue[];
    readonly firstCleanupAtEpochMs: number | null;
    readonly hold: ApiJsonValue;
}

interface Activity {
    /** The signals of this process's own clients that it took in the time. */
    readonly signalsTaken: number;
    readonly queryPreSendMs: DurationSummary;
}

interface ShutdownWindow extends Activity {
    readonly kind: 'shutdown';
    readonly source: 'delivery' | 'replay' | 'unknown';
    readonly reason: string;
    readonly atEpochMs: number;
    readonly deadlineDeltaMs: number | null;
    readonly reportedExpiryAfterShutdownMs: number | null;
    readonly pendingMs: number | null;
    readonly heldMs: number | null;
}

interface Renewal extends RenewalAttempt {
    readonly activity: Activity;
}

interface HealthReport {
    readonly registered: boolean;
    readonly renewed: number;
    readonly renewals: readonly Renewal[];
    readonly shutdown: ShutdownWindow | null;
}

// Deadline margins estimate the monotonic fence from local wall-clock samples.
// A signed cadence delta includes skipped ticks and cannot prove event-loop lag.
export function computeTopologyHealth(input: HealthInput): HealthReport | null {
    const timeline = computeLeaseTimeline(input);
    if (!timeline) {
        return null;
    }
    const { failure, end, heldAt, expiry, deadline, pendingMs, attempts, registered } = timeline;
    const renewals = attempts.map((attempt): Renewal => ({
        ...attempt,
        activity: computeActivity(
            input,
            attempt.startAtEpochMs,
            attempt.startAtEpochMs + (attempt.repositoryMs ?? attempt.pendingMs ?? 0)
        )
    }));
    return {
        registered,
        renewed: renewals.filter((r) => r.outcome === 'held' || r.outcome === 'renewed').length,
        renewals,
        shutdown: failure
            ? {
                kind: 'shutdown',
                atEpochMs: end,
                source: failure.source === 'delivery' || failure.source === 'replay' ? failure.source : 'unknown',
                reason: toShutdownReason(failure.reason),
                deadlineDeltaMs: deadline === null ? null : end - deadline,
                reportedExpiryAfterShutdownMs: expiry === null ? null : expiry - end,
                pendingMs,
                heldMs: heldAt === null ? null : end - heldAt,
                ...computeActivity(input, end - 30000, end)
            }
            : null
    };
}

function toShutdownReason(value: ApiJsonValue | undefined): string {
    switch (value) {
        case 'lease-deadline':
        case 'renewal-rejected':
        case 'consumer-lease-lost':
        case 'renewal-error':
            return value;
        default:
            return 'unknown';
    }
}

function computeActivity(input: HealthInput, start: number, end: number): Activity {
    const sample = (value: ApiJsonValue): value is ApiJsonObject =>
        isApiJsonObject(value) && isNonnegativeInteger(value.atEpochMs) && value.atEpochMs >= start &&
        value.atEpochMs < end;
    const waits = input.pool.flatMap((row) =>
        sample(row) && row.kind === 'query' && isNonnegativeNumber(row.queryPreSendMs)
            ? [row.queryPreSendMs]
            : []
    );
    const signalsTaken = input.timings.filter((row) => sample(row) && row.component === 'rtc-signaling-relay').length;
    return { signalsTaken, queryPreSendMs: computeDurationSummary(waits) };
}
