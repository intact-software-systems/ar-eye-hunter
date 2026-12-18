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
    readonly generationRead: boolean | null;
    readonly reserved: boolean | null;
    readonly transactionPick: TransactionPick | null;
    readonly ahead: QueueAhead | null;
    readonly kind: 'query';
    readonly at: number;
    readonly key: string;
    readonly leaseWaitMs: number | null;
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
        row.kind !== 'query' ||
        !isNonnegativeNumber(queryPreSendMs) || !isNonnegativeNumber(queryResponseMs) ||
        !isNonnegativeNumber(queryCompletionMs)
    ) {
        return undefined;
    }
    const key = queryPhaseKey(queryPreSendMs, queryResponseMs, queryCompletionMs);
    let leaseWaitMs: number | null = null;
    if (row.leaseWaitMs !== undefined) {
        if (!isNonnegativeNumber(row.leaseWaitMs) || row.assignmentMs !== row.leaseWaitMs) {
            return { kind: 'invalid-dispatch', key };
        }
        leaseWaitMs = row.leaseWaitMs;
    }
    if (
        !isNonnegativeNumber(at) ||
        (deferredMs !== null && (!isNonnegativeNumber(deferredMs) || deferredMs > (leaseWaitMs ?? queryPreSendMs)))
    ) {
        return { kind: 'invalid-dispatch', key };
    }
    const ahead = decodeAhead(row.ahead);
    const wait = decodeWait(row);
    return {
        kind: 'query',
        generationRead: typeof row.generationRead === 'boolean' ? row.generationRead : null,
        reserved: typeof row.reserved === 'boolean' ? row.reserved : null,
        at,
        key,
        leaseWaitMs,
        assignmentMs: isNonnegativeNumber(row.assignmentMs) && row.assignmentMs <= (leaseWaitMs ?? queryPreSendMs)
            ? row.assignmentMs
            : null,
        deferredMs,
        ahead,
        wait: wait && { waiting: wait.waiting, fullyLeased: wait.fullyLeased },
        transactionPick: wait && deferredMs !== null && (ahead?.head === 'transaction' || ahead?.head === 'reserve') &&
                ahead.position === wait.waiting
            ? decodeTransactionPick(row.transactionPick, wait)
            : null
    };
}

interface TransactionPick {
    readonly connections: number;
    readonly opening: number;
    readonly leased: number;
    readonly inflight: number;
    readonly unavailable: number;
    readonly typesPending: boolean;
}

interface PoolWait {
    readonly waiting: number;
    readonly fullyLeased: boolean;
    readonly connections: number;
    readonly opening: number;
    readonly leased: number;
    readonly idle: number;
}

function decodeTransactionPick(value: ApiJsonValue | undefined, wait: PoolWait): TransactionPick | null {
    if (!isApiJsonObject(value)) {
        return null;
    }
    const { connections, opening, leased, inflight, unavailable, typesPending } = value;
    if (
        connections !== wait.connections || opening !== wait.opening || !isNonnegativeInteger(leased) ||
        !isNonnegativeInteger(inflight) || !isNonnegativeInteger(unavailable) || typeof typesPending !== 'boolean'
    ) {
        return null;
    }
    // A failed first pick emits wait before shifting the queue or growing the pool.
    // Only the type gate skips the scan. Otherwise any idle unleased connection had to be unusable.
    if (
        typesPending
            ? leased + inflight + unavailable !== 0
            : leased + inflight + unavailable !== connections || leased !== wait.leased || wait.idle > unavailable
    ) {
        return null;
    }
    return { connections, opening, leased, inflight, unavailable, typesPending };
}

function decodeWait({ waiting, leased, connections, idle, opening }: ApiJsonObject): PoolWait | undefined {
    if (
        !isNonnegativeInteger(waiting) || !waiting || !isNonnegativeInteger(leased) ||
        !isNonnegativeInteger(connections) || !isNonnegativeInteger(idle) ||
        !isNonnegativeInteger(opening) || leased + idle > connections
    ) {
        return undefined;
    }
    return {
        waiting,
        leased,
        connections,
        idle,
        opening,
        fullyLeased: connections > 0 && connections === leased && opening === 0
    };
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
