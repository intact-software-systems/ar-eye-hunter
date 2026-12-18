import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '../../../../../shared/api/api-json-value.ts';
import {
    isNonnegativeInteger,
    isNonnegativeNumber
} from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { computeDurationSummary, type DurationSummary } from '../../mixed-rtc/timing/compute-duration-summary.ts';

interface HealthInput {
    readonly events: readonly ApiJsonValue[];
    readonly pool: readonly ApiJsonValue[];
    readonly timings: readonly ApiJsonValue[];
    readonly firstCleanupAtEpochMs: number | null;
    readonly hold: ApiJsonValue;
}

interface ShutdownWindow {
    readonly kind: 'shutdown';
    readonly source: 'delivery' | 'replay' | 'unknown';
    readonly reason: string;
    readonly atEpochMs: number;
    readonly deadlineDeltaMs: number | null;
    readonly reportedExpiryAfterShutdownMs: number | null;
    readonly pendingMs: number | null;
    readonly heldMs: number | null;
    readonly signalDequeues: number;
    readonly queryPreSendMs: DurationSummary;
}

interface HealthReport {
    readonly registered: boolean;
    readonly renewed: number;
    readonly shutdown: ShutdownWindow | null;
}

// Each successful response arms a deadline from the original send, except
// when the harness deliberately prevents the service from seeing that reply.
export function computeTopologyHealth(input: HealthInput): HealthReport | null {
    const { firstCleanupAtEpochMs: cutoff, hold } = input;
    if (cutoff === null) {
        return null;
    }
    const heldAt = isApiJsonObject(hold) && isNonnegativeInteger(hold.atEpochMs) ? hold.atEpochMs : null;
    let registered = false;
    let renewed = 0;
    let sent: number | null = null;
    let expiry: number | null = null;
    let deadline: number | null = null;
    const events = input.events.filter(isApiJsonObject);
    for (const [index, event] of events.entries()) {
        const { atEpochMs: at, kind, status, leaseDurationMs } = event;
        if (!isNonnegativeInteger(at) || at >= cutoff) {
            continue;
        }
        if (kind === 'shutdown') {
            const held = heldAt !== null && heldAt <= at ? at - heldAt : null;
            return {
                registered,
                renewed,
                shutdown: {
                    kind,
                    atEpochMs: at,
                    source: event.source === 'delivery' || event.source === 'replay' ? event.source : 'unknown',
                    reason: shutdownReason(event.reason),
                    deadlineDeltaMs: deadline === null ? null : at - deadline,
                    reportedExpiryAfterShutdownMs: expiry === null ? null : expiry - at,
                    pendingMs: sent === null ? null : at - sent,
                    heldMs: held,
                    ...recentActivity(input, at)
                }
            };
        }
        if (status === 'started') {
            sent = at;
            continue;
        }
        if (sent === null || !isNonnegativeInteger(leaseDurationMs)) {
            continue;
        }
        const startedAt = sent;
        sent = null;
        if (status !== 'registered' && status !== 'renewed') {
            continue;
        }
        registered ||= status === 'registered';
        renewed += Number(status === 'renewed');
        expiry = isNonnegativeInteger(event.leaseExpiresAtEpochMs) ? event.leaseExpiresAtEpochMs : null;
        const withheld = kind === 'renew' && heldAt !== null && heldAt >= at && events[index + 1]?.kind === 'shutdown';
        if (!withheld) {
            deadline = startedAt + leaseDurationMs;
        }
    }
    return { registered, renewed, shutdown: null };
}

function shutdownReason(value: ApiJsonValue | undefined): string {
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

function recentActivity(input: HealthInput, end: number) {
    const sample = (value: ApiJsonValue): value is ApiJsonObject =>
        isApiJsonObject(value) && isNonnegativeInteger(value.atEpochMs) && value.atEpochMs >= end - 30000 &&
        value.atEpochMs < end;
    const waits = input.pool.flatMap((row) =>
        sample(row) && row.kind === 'query' && isNonnegativeNumber(row.queryPreSendMs)
            ? [row.queryPreSendMs]
            : []
    );
    const signalDequeues = input.timings.filter((row) =>
        sample(row) && row.component === 'rtc-signaling-queue' &&
        row.operation === 'dequeued'
    ).length;
    return { signalDequeues, queryPreSendMs: computeDurationSummary(waits) };
}
