import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '../../../../shared/api/api-json-value.ts';
import {
    isNonnegativeInteger,
    isNonnegativeNumber
} from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';

export interface Lease {
    readonly kind: 'transaction' | 'reserve';
    readonly at: number;
    readonly ms: number;
}

interface QueueAhead {
    readonly position: number;
    readonly queries: number;
    readonly transactions: number;
    readonly reserves: number;
    readonly head: 'query' | 'transaction' | 'reserve' | null;
}

export interface QueryDispatch {
    readonly ahead: QueueAhead | null;
    readonly kind: 'query';
    readonly at: number;
    readonly key: string;
    readonly assignmentMs: number | null;
    readonly deferredMs: number | null;
    readonly wait: { readonly waiting: number; readonly fullyLeased: boolean; } | undefined;
}

export function queryPhaseKey(preSend: number, response: number, completion: number): string {
    return JSON.stringify([preSend, response, completion]);
}

interface InvalidDispatch {
    readonly kind: 'invalid-dispatch';
    readonly key: string;
}

export function decodeRtcPoolObservation(row: ApiJsonValue): Lease | QueryDispatch | InvalidDispatch | undefined {
    if (!isApiJsonObject(row)) {
        return undefined;
    }
    const at = row.atEpochMs;
    if (row.kind === 'lease') {
        const { leaseKind, waitedMs } = row;
        return (leaseKind === 'transaction' || leaseKind === 'reserve') && isNonnegativeNumber(waitedMs) &&
                isNonnegativeNumber(at)
            ? { kind: leaseKind, at, ms: waitedMs }
            : undefined;
    }
    const { queryPreSendMs, queryResponseMs, queryCompletionMs, deferredMs } = row;
    if (
        row.kind !== 'query' || !isNonnegativeNumber(queryPreSendMs) || !isNonnegativeNumber(queryResponseMs) ||
        !isNonnegativeNumber(queryCompletionMs)
    ) {
        return undefined;
    }
    const key = queryPhaseKey(queryPreSendMs, queryResponseMs, queryCompletionMs);
    if (
        !isNonnegativeNumber(at) ||
        (deferredMs !== null && (!isNonnegativeNumber(deferredMs) || deferredMs > queryPreSendMs))
    ) {
        return { kind: 'invalid-dispatch', key };
    }
    return {
        kind: 'query',
        at,
        key,
        assignmentMs: isNonnegativeNumber(row.assignmentMs) && row.assignmentMs <= queryPreSendMs
            ? row.assignmentMs
            : null,
        deferredMs,
        ahead: decodeAhead(row.ahead),
        wait: decodeWait(row)
    };
}

function decodeWait({ waiting, leased, connections, idle, opening }: ApiJsonObject) {
    if (
        !isNonnegativeInteger(waiting) || !waiting || !isNonnegativeInteger(leased) ||
        !isNonnegativeInteger(connections) || !isNonnegativeInteger(idle) ||
        !isNonnegativeInteger(opening) || leased + idle > connections
    ) {
        return undefined;
    }
    return { waiting, fullyLeased: connections > 0 && connections === leased && opening === 0 };
}

// Snapshot before enqueue. The later pool wait event can follow a partial drain.
function decodeAhead(value: ApiJsonValue | undefined): QueueAhead | null {
    if (!isApiJsonObject(value)) {
        return null;
    }
    const { queries, transactions, reserves, head } = value;
    if (!isNonnegativeInteger(queries) || !isNonnegativeInteger(transactions) || !isNonnegativeInteger(reserves)) {
        return null;
    }
    const position = queries + transactions + reserves + 1;
    if (!Number.isSafeInteger(position)) {
        return null;
    }
    if (
        (head === null && position === 1) || (head === 'query' && queries > 0) ||
        (head === 'transaction' && transactions > 0) || (head === 'reserve' && reserves > 0)
    ) {
        return { position, queries, transactions, reserves, head };
    }
    return null;
}
