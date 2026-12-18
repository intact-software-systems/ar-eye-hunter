import type { RTC_SIGNALING_STAGES } from '../../../../shared/webrtc/rtc-signaling-diagnostics.ts';
import type { QueryDispatch } from './decode-rtc-pool-observation.ts';
import type { RtcDispatchPhases } from './decode-rtc-timing.ts';

export interface Assignment {
    readonly route: 'localShared' | 'localReserved' | 'clusterNotice' | 'unclassified';
    readonly transactionPick: QueryDispatch['transactionPick'];
    readonly ahead: QueryDispatch['ahead'];
    readonly ordinal: number;
    readonly preSendMs: number;
    readonly beforeDeferralMs: number;
    readonly deferredToAssignmentMs: number;
    readonly assignedToSendMs: number;
    readonly waiting: number | null;
    readonly fullyLeased: boolean | null;
}

export interface Relay {
    readonly operation: typeof RTC_SIGNALING_STAGES.relay[number];
    readonly message: string;
    readonly start: number;
    readonly key: string;
    readonly at: number;
    readonly earliestCompletion: number;
    readonly preSend: number;
    readonly response: number;
}

// Confirm the route against the driver flags of the matched query.
function route(relay: Relay, row: QueryDispatch): Assignment['route'] {
    if (relay.operation === 'local-send' && row.generationRead && row.reserved !== null) {
        return row.reserved ? 'localReserved' : 'localShared';
    }
    if (relay.operation === 'cluster-notice' && row.generationRead === false && row.reserved === false) {
        return 'clusterNotice';
    }
    return 'unclassified';
}

interface QueryObservations {
    readonly relays: ReadonlyMap<string, readonly Relay[]>;
    readonly queries: ReadonlyMap<string, QueryDispatch | null>;
}

export function correlateQuery(observations: QueryObservations, relay: Relay): QueryDispatch | undefined {
    const row = observations.queries.get(relay.key);
    if (
        row && observations.relays.get(relay.key)?.length === 1 &&
        row.at >= relay.earliestCompletion + Math.floor(row.leaseWaitMs ?? 0) &&
        row.at <= relay.at
    ) {
        return row;
    }
}

// Only a synchronous pool wait proves queue pressure. Assignment includes earlier scheduling
// and query construction. Treat unmatched timings as missing evidence, never as zero latency.
export function computeAssignments(
    observations: QueryObservations,
    dispatches: ReadonlyMap<string, RtcDispatchPhases | null>
): Assignment[] {
    const assignments: Assignment[] = [];
    const seen = new Set<number>();
    const ambiguous = new Set<number>();
    for (const relay of Array.from(observations.relays.values()).flat()) {
        const dispatch = dispatches.get(relay.message);
        if (
            !dispatch ||
            relay.start < dispatch.startedAtEpochMs || relay.at > dispatch.returnedAtEpochMs
        ) {
            continue;
        }
        if (seen.has(dispatch.ordinal)) {
            ambiguous.add(dispatch.ordinal);
            continue;
        }
        seen.add(dispatch.ordinal);
        const row = correlateQuery(observations, relay);
        if (!row || row.assignmentMs === null) {
            continue;
        }
        // A query can already have a connection when dispatch returns while the driver
        // still defers its send. Count that tail only once, entirely after assignment.
        // A reserved batch acquires its connection before the driver starts timing the query.
        const preSendMs = relay.preSend + (row.leaseWaitMs ?? 0);
        const returned = (row.leaseWaitMs ?? relay.preSend) - (row.deferredMs ?? 0);
        const beforeDeferralMs = Math.min(row.assignmentMs, returned);
        if (row.wait && row.deferredMs !== null && row.assignmentMs < returned) {
            continue;
        }
        const wait = row.deferredMs === null ? undefined : row.wait;
        assignments.push({
            route: route(relay, row),
            ordinal: dispatch.ordinal,
            ahead: row.ahead,
            transactionPick: row.transactionPick,
            preSendMs,
            beforeDeferralMs,
            deferredToAssignmentMs: row.assignmentMs - beforeDeferralMs,
            assignedToSendMs: preSendMs - row.assignmentMs,
            waiting: wait?.waiting ?? null,
            fullyLeased: wait?.fullyLeased ?? null
        });
    }
    return assignments.filter((row) => !ambiguous.has(row.ordinal));
}
