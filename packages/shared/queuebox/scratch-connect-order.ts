import { toCreatedAtEpochMs } from './resource-inbox/resource-inbox-claim-order.ts';
import type { ResourceEntry } from './ResourceEntry.ts';

// SCRATCH evidence seam, never merged: selects how a WebSocket connect is ordered against the session's current
// generation, and how its close record is ordered.
// - 'clock': main's rule (start, then id).
// - 'counter' (ii): a per-session number raised in the connect transaction.
// - 'queue' (iii): the connect's AppInbox row number (`ri_row_id`).
// - 'queued-process' (iv-a): the connect row's `created_ts` as main stores it, the enqueuing process's clock to the ms,
//   ties broken by row number.
// - 'queued-store' (iv-b): the connect row's creation instant stamped by the store's own clock at insert (Postgres would
//   use `clock_timestamp()`), to the microsecond.
// - 'queued-store-connect-only' (iv-b, narrowed): as 'queued-store', but the store stamps only an authorised connect's
//   own row; every other row keeps the enqueuing process's instant.
export type ScratchConnectOrder =
    | 'clock'
    | 'counter'
    | 'queue'
    | 'queued-process'
    | 'queued-store'
    | 'queued-store-connect-only';

/** The resource id prefix of an authorised WebSocket connect's AppInbox row. */
export const SCRATCH_AUTHORISED_WS_CONNECT_RESOURCE_PREFIX = 'authorised-ws-connect';

let order: ScratchConnectOrder = readInitialOrder();

function readInitialOrder(): ScratchConnectOrder {
    const env = (globalThis as { process?: { env?: Record<string, string | undefined>; }; }).process?.env;
    const value = env?.SCRATCH_CONNECT_ORDER;
    return value === 'counter' || value === 'queue' || value === 'queued-process' || value === 'queued-store' ||
            value === 'queued-store-connect-only'
        ? value
        : 'clock';
}

export function getScratchConnectOrder(): ScratchConnectOrder {
    return order;
}

export function setScratchConnectOrder(next: ScratchConnectOrder): void {
    order = next;
}

/** Whether the order comes from the connect's queue row, so the memory store must number its rows. */
export function isScratchQueueRowOrdered(): boolean {
    return order === 'queue' || order === 'queued-process' || order === 'queued-store' ||
        order === 'queued-store-connect-only';
}

/** Whether the store stamps this new row's creation instant with its own clock. */
export function isScratchStoreStampedRow(resourceId: string): boolean {
    return order === 'queued-store' ||
        (order === 'queued-store-connect-only' && resourceId.startsWith(SCRATCH_AUTHORISED_WS_CONNECT_RESOURCE_PREFIX));
}

// A command's or a close fact's order value. Exact-key validation refuses an added field on either, so the handler
// files the value beside the object and the computations read it from here; `null` is a close with no order value.
const orderValues = new WeakMap<object, number | null>();

export function setScratchOrderValue(owner: object, value: number | null): void {
    orderValues.set(owner, value);
}

export function getScratchOrderValue(owner: object): number | null | undefined {
    return orderValues.get(owner);
}

/**
 * A connect's order value from its own queue row, by the selected mode: its row number; its stored creation instant to
 * the millisecond with the row number's last three digits as the tie-break (the process clock, as main stores it); or
 * its store-stamped creation instant in microseconds.
 */
export function toScratchQueueOrderValue(entry: ResourceEntry): number {
    const rowId = Number(entry.db?.id ?? Number.NaN);
    if (!Number.isSafeInteger(rowId) || rowId < 1) {
        throw new TypeError('SCRATCH queue order: the queue row has no row number');
    }
    if (order === 'queue') {
        return rowId;
    }
    if (order === 'queued-process') {
        return toCreatedAtEpochMs(entry.audit.createdTs) * 1_000 + (rowId % 1_000);
    }
    return Number(entry.audit.createdTs.toZonedDateTime('UTC').epochNanoseconds / 1_000n);
}
