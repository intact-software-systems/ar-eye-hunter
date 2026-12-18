import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '../../../../../shared/api/api-json-value.ts';
import { computeDurationSummary, type DurationSummary } from '../../mixed-rtc/timing/compute-duration-summary.ts';
import type { ObservedQueue } from '../compute-observed-queue.ts';
import type { RtcPoolPressure } from '../compute-rtc-pool-pressure.ts';
import { decodeRtcTiming, type RtcDispatchPhases } from '../decode-rtc-timing.ts';
import type { Assignment } from '../measure-query-assignment.ts';
import { unique } from '../rtc-answer-timing.ts';

interface PoolInput {
    readonly firstCleanupAtEpochMs: number | null;
    readonly trace: { readonly observedQueue: readonly ObservedQueue[]; };
    readonly records: readonly (readonly ApiJsonObject[])[];
    readonly pools: readonly (readonly ApiJsonValue[])[];
    readonly pressure: readonly RtcPoolPressure[];
}

interface QueryCoverage {
    readonly generationReads: number;
    readonly reservedReads: number;
    readonly otherPreSendMs: DurationSummary;
}
interface AssignmentWindow extends AssignmentTotals {
    readonly matchedDispatches: number;
    readonly byRoute: Readonly<Record<Assignment['route'], AssignmentTotals>>;
}
interface AssignmentTotals {
    readonly assignments: number;
    readonly waiting: number;
    readonly waitingToAssignmentMs: number | null;
    readonly reserveHeadToAssignmentMs: number | null;
    readonly blockedReserve: number;
    readonly transactionHeadToAssignmentMs: number | null;
    readonly fullyLeased: number;
    readonly blockedTransaction: number;
    readonly transactionInflight: number;
    readonly preSendMs: number | null;
    readonly beforeDeferralMs: number | null;
    readonly deferredToAssignmentMs: number | null;
    readonly assignedToSendMs: number | null;
}
interface Replica extends QueryCoverage, AssignmentWindow {
    readonly beforeCleanup: AssignmentWindow | null;
    readonly publisher: number | null;
    readonly dispatches: number;
    readonly leaseWaitMs: DurationSummary;
    readonly expiryWindows: readonly AssignmentWindow[];
}
interface Match {
    readonly dispatch: RtcDispatchPhases;
    readonly assignment: Assignment | undefined;
    readonly queue: ObservedQueue;
}

function key(row: RtcDispatchPhases): string {
    return JSON.stringify([row.ordinal, row.startedAtEpochMs, row.returnedAtEpochMs]);
}

// API array position and publisher ordinals are independent. Use only dispatches
// unique on both sides. Driver phase matching belongs to computeRtcPoolPressure.
export function computePublisherPool({ trace, records, pools, pressure, firstCleanupAtEpochMs }: PoolInput): Replica[] {
    const rows = records.map((api) =>
        api.flatMap((row) => {
            const timing = decodeRtcTiming(row);
            return timing?.component === 'rtc-signaling-dispatch' ? [timing.details] : [];
        })
    );
    const byKey = Map.groupBy(rows.flat(), key);
    const byPublisher = Map.groupBy(
        trace.observedQueue.flatMap((queue) => queue.dispatches.map((dispatch) => ({ queue, dispatch }))),
        (row) => key(row.dispatch)
    );
    return rows.map((api, index) => {
        const ordinals = Map.groupBy(api, (row) => row.ordinal);
        const assignments = Map.groupBy(pressure[index].assignments, (row) => row.ordinal);
        const matches: Match[] = [];
        for (const dispatch of api) {
            const id = key(dispatch);
            const pair = unique(byPublisher.get(id) ?? []);
            if (!pair || byKey.get(id)?.length !== 1 || ordinals.get(dispatch.ordinal)?.length !== 1) {
                continue;
            }
            matches.push({
                dispatch,
                queue: pair.queue,
                assignment: unique(assignments.get(dispatch.ordinal) ?? []) ?? undefined
            });
        }
        const queue = unique([...new Set(matches.map((row) => row.queue))]);
        const expiryWindows = queue?.expiredUnclaimed.map((window) =>
            summarize(matches.filter(({ dispatch }) =>
                dispatch.startedAtEpochMs >= window.queuedAtMs && dispatch.returnedAtEpochMs <= window.expiresAtMs
            ))
        ) ?? [];
        return {
            publisher: queue?.publisher ?? null,
            dispatches: api.length,
            ...summarize(matches),
            beforeCleanup: firstCleanupAtEpochMs === null
                ? null
                : summarize(matches.filter(({ dispatch }) =>
                    dispatch.returnedAtEpochMs < firstCleanupAtEpochMs
                )),
            ...coverage(pools[index]),
            leaseWaitMs: pressure[index].overall.leaseWaitMs,
            expiryWindows
        };
    });
}

function summarize(matches: readonly Match[]): AssignmentWindow {
    const rows = matches.flatMap((row) => row.assignment ?? []);
    const routes = Map.groupBy(rows, (row) => row.route);
    return {
        matchedDispatches: matches.length,
        ...totals(rows),
        byRoute: {
            localShared: totals(routes.get('localShared')),
            localReserved: totals(routes.get('localReserved')),
            clusterNotice: totals(routes.get('clusterNotice')),
            unclassified: totals(routes.get('unclassified'))
        }
    };
}

function totals(rows: readonly Assignment[] = []): AssignmentTotals {
    function sum(
        field: 'preSendMs' | 'beforeDeferralMs' | 'deferredToAssignmentMs' | 'assignedToSendMs',
        subset = rows
    ) {
        return subset.length ? subset.reduce((total, row) => total + row[field], 0) : null;
    }
    // Snapshot categories overlap. Their intervals do not imply a blocker stayed in place.
    const waiting = rows.filter((row) => row.waiting !== null);
    const blocked = rows.filter((row) => row.transactionPick && row.ahead?.head === 'transaction');
    const reserve = rows.filter((row) => row.transactionPick && row.ahead?.head === 'reserve');
    return {
        assignments: rows.length,
        waiting: waiting.length,
        waitingToAssignmentMs: sum('deferredToAssignmentMs', waiting),
        reserveHeadToAssignmentMs: sum('deferredToAssignmentMs', reserve),
        blockedReserve: reserve.length,
        transactionHeadToAssignmentMs: sum('deferredToAssignmentMs', blocked),
        fullyLeased: rows.filter((row) => row.fullyLeased).length,
        blockedTransaction: blocked.length,
        transactionInflight: blocked.filter((row) => row.transactionPick?.inflight).length,
        preSendMs: sum('preSendMs'),
        beforeDeferralMs: sum('beforeDeferralMs'),
        deferredToAssignmentMs: sum('deferredToAssignmentMs'),
        assignedToSendMs: sum('assignedToSendMs')
    };
}

function coverage(pool: readonly ApiJsonValue[]): QueryCoverage {
    let generationReads = 0, reservedReads = 0;
    const others: number[] = [];
    for (const row of pool) {
        if (!isApiJsonObject(row) || row.kind !== 'query') {
            continue;
        }
        if (row.generationRead === true) {
            generationReads++;
            if (row.reserved === true) {
                reservedReads++;
            }
        }
        else if (row.generationRead === false && typeof row.queryPreSendMs === 'number' && row.queryPreSendMs >= 0) {
            others.push(row.queryPreSendMs);
        }
    }
    return { generationReads, reservedReads, otherPreSendMs: computeDurationSummary(others) };
}
