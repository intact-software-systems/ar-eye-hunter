import { isApiJsonObject, type ApiJsonObject } from '../../../../../shared/api/api-json-value.ts';
import {
    isIdentity,
    isNonnegativeInteger,
    isNonnegativeNumber
} from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { computeDurationSummary } from '../../mixed-rtc/timing/compute-duration-summary.ts';

import type { computeHeartbeatWaits } from './compute-heartbeat-waits.ts';

interface Observations {
    readonly heartbeats: ReturnType<typeof computeHeartbeatWaits>;
    readonly pressureStartedAtEpochMs: number | null;
    readonly firstCleanupAtEpochMs: number | null;
    readonly replicaIndex: number;
    readonly records: readonly (readonly ApiJsonObject[])[];
}

function heartbeatRows(records: Observations['records'], cutoff: number) {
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

// The observer copies the wait duration exactly, then timestamps the same callback.
// Allow 2 ms between clock reads. Never break ties by proximity or journal order.
// A worker timing is evidence of execution, not the persisted business result.
export function computeHeartbeatCompletions(input: Observations) {
    const { heartbeats, pressureStartedAtEpochMs: origin, firstCleanupAtEpochMs: cutoff, replicaIndex } = input;
    if (!heartbeats || origin === null || cutoff === null) {
        return null;
    }
    const rows = heartbeatRows(input.records, cutoff);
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
    const lastPoll = { new: 0, reserved: 0, otherOrMissing: 0 };
    const budgets: number[] = [];
    const handlerDelays: number[] = [];
    const handlerLeads: number[] = [];
    let handlerActionOkSameMillisecond = 0;
    const transactions = [];
    let ambiguous = 0;
    let unmatched = 0;
    for (const { request, matches, multiple } of candidates) {
        const [wait] = matches;
        if (multiple || matches.length > 1 || (wait && claims.get(wait.requestId)?.length !== 1)) {
            ambiguous++;
            continue;
        }
        if (!wait || request.finishAfterPressureMs === null) {
            unmatched++;
            continue;
        }
        const finish = origin + request.finishAfterPressureMs;
        const chain = byRequest.get(wait.requestId) ?? [];
        const fallbacks = chain.filter((row) => row.operation === 'wait-fallback');
        const handlers = chain.filter((row) => row.operation === 'handler-action' && row.status === 'ok');
        if (
            chain.some((row) => row.details.type !== wait.details.type) ||
            chain.filter((row) => row.operation === 'wait-completion').length !== 1 ||
            fallbacks.length > 1 || handlers.length > 1
        ) {
            ambiguous++;
            continue;
        }
        const [fallback] = fallbacks;
        const budget = wait.details.waitMaxElapsedMsecs;
        if (
            !fallback || fallback.replica !== replicaIndex || fallback.status !== 'ok' ||
            fallback.atEpochMs < wait.atEpochMs || fallback.atEpochMs > finish || !isNonnegativeNumber(budget)
        ) {
            unmatched++;
            continue;
        }
        budgets.push(budget);
        const polls = chain.filter((row) =>
            row.replica === replicaIndex && row.operation === 'wait-poll' && row.atEpochMs <= wait.atEpochMs
        );
        const latest = Math.max(...polls.map((row) => row.atEpochMs));
        const final = polls.filter((row) => row.atEpochMs === latest);
        const state = final.length === 1 ? final[0].details.queueObservation : null;
        if (state === 'NEW') {
            lastPoll.new++;
        }
        else if (state === 'RESERVED') {
            lastPoll.reserved++;
        }
        else {
            lastPoll.otherOrMissing++;
        }
        const [handler] = handlers;
        if (handler && handler.atEpochMs > finish) {
            handlerDelays.push(handler.atEpochMs - finish);
        }
        else if (handler && handler.atEpochMs < finish) {
            handlerLeads.push(finish - handler.atEpochMs);
        }
        else if (handler) {
            handlerActionOkSameMillisecond++;
        }
        transactions.push(...chain.filter((row) => row.operation === 'transaction'));
    }
    return {
        responses503: failures.length,
        unmatched,
        ambiguous,
        fallbacks: budgets.length,
        lastPoll,
        waitBudgetMs: computeDurationSummary(budgets),
        handlerActionOkBeforeResponseMs: computeDurationSummary(handlerLeads),
        handlerActionOkSameMillisecond,
        handlerActionOkAfterResponseMs: computeDurationSummary(handlerDelays),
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
