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

export interface HeartbeatReport {
    readonly requests: readonly RequestWaits[];
    readonly all: Cohort;
    readonly early: Cohort | null;
    readonly middle: Cohort | null;
    readonly late: Cohort | null;
}

interface HeartbeatWindow {
    readonly events: readonly ApiJsonValue[];
    readonly pressureStartedAtEpochMs: number | null;
    readonly firstCleanupAtEpochMs: number | null;
}

const operations = new Set([
    'enqueue',
    'wait-completion',
    'read-result',
    'enqueueAndWaitForResult',
    'query-pre-send',
    'query-response',
    'transaction-wait',
    'transaction-held',
    'before-handler'
]);

interface Phase {
    readonly observedAfterPressureMs: number | null;
    readonly operation: string;
    readonly durationMs: number;
}

interface RequestWaits {
    hold: null | 'selected' | 'released';
    readonly ordinal: number;
    readonly scope: 'group' | 'session';
    readonly startAtEpochMs: number;
    readonly startAfterPressureMs: number | null;
    finishAfterPressureMs: number | null;
    status: number | null;
    aborted: boolean | null;
    durationMs: number | null;
    readonly phases: Phase[];
}

interface PhaseSummary {
    readonly requests: number;
    readonly durationMs: DurationSummary;
}

interface Cohort {
    readonly holds: { readonly selected: number; readonly released: number; readonly censored: number; };
    readonly started: number;
    readonly completed: number;
    readonly unfinished: number;
    readonly aborted: number;
    readonly statuses: Readonly<Record<string, number>>;
    readonly requestMs: DurationSummary;
    readonly operations: Readonly<Record<string, PhaseSummary>>;
}

// A delayed response belongs to its start cohort even when a later heartbeat finishes first.
// #1194 had first starts within four seconds and disconnects just after 24 seconds.
export function computeHeartbeatWaits(
    { events, pressureStartedAtEpochMs: origin, firstCleanupAtEpochMs: cutoff }: HeartbeatWindow
): HeartbeatReport | null {
    if (cutoff === null) {
        return null;
    }
    const requests = computeRequests(events, origin, cutoff);
    const hasPressure = origin !== null && origin < cutoff;
    function cohort(min: number, max: number): Cohort | null {
        if (!hasPressure) {
            return null;
        }
        return summarize(requests.filter(({ startAfterPressureMs: at }) => at !== null && at >= min && at < max));
    }
    return {
        requests,
        all: summarize(requests),
        early: cohort(0, 4000),
        middle: cohort(4000, 24000),
        late: cohort(24000, Infinity)
    };
}

function computeRequests(events: readonly ApiJsonValue[], origin: number | null, cutoff: number): RequestWaits[] {
    const byOrdinal = new Map<number, RequestWaits>();
    for (const event of events) {
        if (!isApiJsonObject(event) || !isNonnegativeInteger(event.atEpochMs)) {
            throw new Error('Invalid heartbeat timestamp');
        }
        const { atEpochMs, ordinal } = event;
        if (atEpochMs >= cutoff) {
            continue;
        }
        if (!isNonnegativeInteger(ordinal)) {
            throw new Error('Invalid heartbeat ordinal');
        }
        const offset = origin === null ? null : atEpochMs - origin;
        if (event.kind === 'started') {
            if (ordinal !== byOrdinal.size + 1 || (event.scope !== 'group' && event.scope !== 'session')) {
                throw new Error('Invalid heartbeat start');
            }
            byOrdinal.set(ordinal, {
                hold: null,
                ordinal,
                scope: event.scope,
                startAtEpochMs: atEpochMs,
                startAfterPressureMs: offset,
                finishAfterPressureMs: null,
                status: null,
                aborted: null,
                durationMs: null,
                phases: []
            });
            continue;
        }
        const request = byOrdinal.get(ordinal);
        if (!request || request.status !== null || atEpochMs < request.startAtEpochMs) {
            throw new Error('Unmatched heartbeat observation');
        }
        record(request, event, offset);
    }
    return [...byOrdinal.values()];
}

function record(request: RequestWaits, event: ApiJsonObject, offset: number | null): void {
    const { kind, durationMs, operation, status, aborted } = event;
    if (kind === 'selected') {
        if (request.hold !== null) {
            throw new Error('Duplicate heartbeat selection');
        }
        request.hold = 'selected';
        return;
    }
    if (!isNonnegativeNumber(durationMs)) {
        throw new Error('Invalid heartbeat duration');
    }
    if (kind === 'phase') {
        if (typeof operation !== 'string' || !operations.has(operation)) {
            throw new Error('Unexpected heartbeat phase');
        }
        if (operation === 'before-handler') {
            if (request.hold !== 'selected') {
                throw new Error('Unmatched heartbeat release');
            }
            request.hold = 'released';
        }
        request.phases.push({ operation, durationMs, observedAfterPressureMs: offset });
        return;
    }
    if (
        kind !== 'finished' || !isNonnegativeInteger(status) || (status !== 0 && status < 100) || status > 599 ||
        typeof aborted !== 'boolean'
    ) {
        throw new Error('Invalid heartbeat outcome');
    }
    request.finishAfterPressureMs = offset;
    request.durationMs = durationMs;
    request.aborted = aborted;
    request.status = status;
}

// Phases may overlap. Count measured requests and observations independently;
// an absent operation supplies no evidence of a zero wait.
function summarize(requests: readonly RequestWaits[]): Cohort {
    const selected = requests.filter((r) => r.hold !== null).length;
    const released = requests.filter((r) => r.hold === 'released').length;
    const durations = requests.flatMap((r) => r.durationMs ?? []);
    const statuses: Record<string, number> = {};
    const measured: Record<string, PhaseSummary> = {};
    const observations = Map.groupBy(requests.flatMap((r) => r.phases), (phase) => phase.operation);
    for (const [name, phases] of observations) {
        measured[name] = {
            requests: requests.filter((r) => r.phases.some((p) => p.operation === name)).length,
            durationMs: computeDurationSummary(phases.map((p) => p.durationMs))
        };
    }
    for (const { status } of requests) {
        if (status !== null) {
            statuses[status] = (statuses[status] ?? 0) + 1;
        }
    }
    return {
        started: requests.length,
        holds: { selected, released, censored: selected - released },
        completed: durations.length,
        unfinished: requests.length - durations.length,
        aborted: requests.filter((r) => r.aborted).length,
        statuses,
        requestMs: computeDurationSummary(durations),
        operations: measured
    };
}
