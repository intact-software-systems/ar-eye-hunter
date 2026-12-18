import {
    isApiJsonObject,
    type ApiJsonObject,
    type ApiJsonValue
} from '../../../../../shared/api/api-json-value.ts';

import {
    isIdentity,
    isNonnegativeInteger,
    isNonnegativeNumber
} from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { computeDurationSummary, type DurationSummary } from '../../mixed-rtc/timing/compute-duration-summary.ts';

import type { HeartbeatReport } from './compute-heartbeat-waits.ts';

interface Observations {
    readonly heartbeats: HeartbeatReport | null;
    readonly pressureStartedAtEpochMs: number | null;
    readonly firstCleanupAtEpochMs: number | null;
    readonly replicaIndex: number;
    readonly records: readonly (readonly ApiJsonObject[])[];
}

interface HeartbeatCompletions {
    readonly responses503: number;
    readonly unmatched: number;
    readonly ambiguous: number;
    readonly fallbacks: number;
    readonly lastPoll: { readonly new: number; readonly reserved: number; readonly otherOrMissing: number; };
    readonly waitBudgetMs: DurationSummary;
    readonly handlerActionOkBeforeResponseMs: DurationSummary;
    readonly handlerActionOkSameMillisecond: number;
    readonly handlerActionOkAfterResponseMs: DurationSummary;
    readonly transactions: {
        readonly ok: number;
        readonly error: number;
        readonly queueAgeMs: DurationSummary;
        readonly beginWaitMs: DurationSummary;
    };
}

interface HeartbeatRow {
    readonly replica: number;
    readonly operation: ApiJsonValue | undefined;
    readonly status: ApiJsonValue | undefined;
    readonly details: ApiJsonObject;
    readonly atEpochMs: number;
    readonly requestId: string;
    readonly durationMs: ApiJsonValue | undefined;
}

interface Fallback {
    readonly budget: number;
    readonly state: keyof HeartbeatCompletions['lastPoll'];
    readonly handlerOffset: number | undefined;
    readonly transactions: readonly HeartbeatRow[];
}

type Completion = Fallback | 'unmatched' | 'ambiguous';

// The observer copies the wait duration exactly, then timestamps the same callback.
// Allow 2 ms between clock reads. Never break ties by proximity or journal order.
// A worker timing is evidence of execution, not the persisted business result.
export function computeHeartbeatCompletions(input: Observations): HeartbeatCompletions | null {
    const { heartbeats, pressureStartedAtEpochMs: origin, firstCleanupAtEpochMs: cutoff, replicaIndex } = input;
    if (!heartbeats || origin === null || cutoff === null) {
        return null;
    }
    const rows = toHeartbeatRows(input.records, cutoff);
    const byRequest = Map.groupBy(rows, (row) => row.requestId);
    const waits = rows.filter((row) =>
        row.replica === replicaIndex && row.operation === 'wait-completion' && row.status === 'error'
    );
    const failures = heartbeats.requests.filter((request) => request.status === 503);
    const candidates = failures.map((request) => {
        const type = request.scope === 'session' ? 'CLIENT_SESSION_HEARTBEAT' : 'GROUP_PRESENCE_HEARTBEAT';
        const phases = request.phases.filter((phase) => phase.operation === 'wait-completion');
        const matches = phases.flatMap((phase) =>
            waits.filter((row) =>
                row.details.type === type && row.durationMs === phase.durationMs &&
                phase.observedAfterPressureMs !== null &&
                Math.abs(row.atEpochMs - (origin + phase.observedAfterPressureMs)) <= 2
            )
        );
        return { request, matches, multiple: phases.length > 1 };
    });
    const claims = Map.groupBy(candidates.flatMap(({ matches }) => matches), (row) => row.requestId);

    const results = candidates.map(({ request, matches, multiple }) => {
        const [wait] = matches;
        if (multiple || matches.length > 1 || (wait && claims.get(wait.requestId)?.length !== 1)) {
            return 'ambiguous';
        }
        if (!wait || request.finishAfterPressureMs === null) {
            return 'unmatched';
        }
        return resolveFallback(wait, byRequest.get(wait.requestId) ?? [], origin + request.finishAfterPressureMs);
    });
    return computeSummary(results);
}

function resolveFallback(wait: HeartbeatRow, chain: readonly HeartbeatRow[], finish: number): Completion {
    const replicaIndex = wait.replica;
    const fallbacks = chain.filter((row) => row.operation === 'wait-fallback');
    const handlers = chain.filter((row) => row.operation === 'handler-action' && row.status === 'ok');
    if (
        chain.some((row) => row.details.type !== wait.details.type) ||
        chain.filter((row) => row.operation === 'wait-completion').length !== 1 ||
        fallbacks.length > 1 || handlers.length > 1
    ) {
        return 'ambiguous';
    }
    const [fallback] = fallbacks;
    const budget = wait.details.waitMaxElapsedMsecs;
    if (
        !fallback || fallback.replica !== replicaIndex || fallback.status !== 'ok' ||
        fallback.atEpochMs < wait.atEpochMs || fallback.atEpochMs > finish || !isNonnegativeNumber(budget)
    ) {
        return 'unmatched';
    }
    const polls = chain.filter((row) =>
        row.replica === replicaIndex && row.operation === 'wait-poll' && row.atEpochMs <= wait.atEpochMs
    );
    const latest = Math.max(...polls.map((row) => row.atEpochMs));
    const final = polls.filter((row) => row.atEpochMs === latest);
    const state = final.length === 1 ? final[0].details.queueObservation : null;

    return {
        budget,
        state: state === 'NEW' ? 'new' : state === 'RESERVED' ? 'reserved' : 'otherOrMissing',
        handlerOffset: handlers.length ? handlers[0].atEpochMs - finish : undefined,
        transactions: chain.filter((row) => row.operation === 'transaction')
    };
}

function computeSummary(results: readonly Completion[]): HeartbeatCompletions {
    const matched = results.filter((result) => typeof result !== 'string');
    const lastPoll = { new: 0, reserved: 0, otherOrMissing: 0 };
    for (const { state } of matched) {
        lastPoll[state]++;
    }
    const offsets = matched.flatMap(({ handlerOffset }) => handlerOffset ?? []);
    const transactions = matched.flatMap(({ transactions }) => transactions);
    return {
        responses503: results.length,
        unmatched: results.filter((result) => result === 'unmatched').length,
        ambiguous: results.filter((result) => result === 'ambiguous').length,
        fallbacks: matched.length,
        lastPoll,
        waitBudgetMs: computeDurationSummary(matched.map((row) => row.budget)),
        handlerActionOkBeforeResponseMs: computeDurationSummary(offsets.filter((ms) => ms < 0).map(Math.abs)),
        handlerActionOkSameMillisecond: offsets.filter((ms) => ms === 0).length,
        handlerActionOkAfterResponseMs: computeDurationSummary(offsets.filter((ms) => ms > 0)),
        transactions: {
            ok: transactions.filter((row) => row.status === 'ok').length,
            error: transactions.filter((row) => row.status === 'error').length,
            queueAgeMs: computeDurationSummary(
                transactions.map((row) => row.details.queueAgeMs).filter(isNonnegativeNumber)
            ),
            beginWaitMs: computeDurationSummary(
                transactions.map((row) => row.details.beginWaitMs).filter(isNonnegativeNumber)
            )
        }
    };
}

function toHeartbeatRows(records: Observations['records'], cutoff: number): HeartbeatRow[] {
    return records.flatMap((journal, replica) =>
        journal.flatMap((row) => {
            const { component, operation, status, details, atEpochMs, requestId, durationMs } = row;
            if (
                component !== 'app-inbox-phase' ||
                !isNonnegativeInteger(atEpochMs) || atEpochMs >= cutoff ||
                !isIdentity(requestId) || !isApiJsonObject(details) ||
                (details.type !== 'CLIENT_SESSION_HEARTBEAT' && details.type !== 'GROUP_PRESENCE_HEARTBEAT')
            ) {
                return [];
            }
            return [{ replica, operation, status, details, atEpochMs, requestId, durationMs }];
        })
    );
}
