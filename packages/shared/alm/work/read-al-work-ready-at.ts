import { NonRetryableException } from '../../queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import { EntityStatus, type ResourceEntry } from '../../queuebox/ResourceEntry.ts';
import { isALWorkLeaseSweepDeferred, type ALWorkLeaseSweepState } from './al-work-lease-recovery.ts';
import { computeALWorkLeaseUntilMs, type ALWorkPageScan, type ALWorkQueuePort } from './al-work-queue-port.ts';

/**
 * Every status is read in due order, so each page holds the earliest of its rows: a reserved row's place is its
 * reservation start, and this owner's leases are one length, so the reserved page holds the leases that end first.
 * A gap that order does not close, as key order did not: a reserved row whose own sweep is closed (the finalization
 * sweep once it has spent its attempts, the timeout sweep before that) is read but never advertised, so a work type's
 * reserved page made only of such rows hides a lapsed lease behind it whose sweep is open, until the closed window
 * opens (up to one lease).
 */
const AL_WORK_READINESS_STATUSES = [EntityStatus.NEW, EntityStatus.RETRY, EntityStatus.RESERVED] as const;

export interface ReadALWorkReadyAtInput {
    readonly nowMs: number;
    readonly pageSize: number;
    readonly leaseMs: number;
    readonly leaseSweeps: ALWorkLeaseSweepState;
    /** The time an owner's own gate holds a work type's rows to; undefined leaves each row's own ready time. */
    readonly readHeldUntilMs: (typeId: string) => number | undefined;
}

/**
 * When the row is next claimable: a reserved row at its lease end, any other at its `nextTs`, else when it was
 * created. A reserved row without its reservation start throws `NonRetryableException`.
 */
export function resolveALWorkEntryReadyAt(entry: ResourceEntry, leaseMs: number): number {
    if (entry.status === EntityStatus.RESERVED) {
        if (entry.dequeueAudit.startTs === undefined) {
            throw new NonRetryableException('Work reservation start is missing');
        }
        return computeALWorkLeaseUntilMs(entry, leaseMs);
    }
    return resolveALWorkEntryDueAtMs(entry);
}

/** When the row came due, whatever status it carries: its `nextTs`, else when it was created. */
export function resolveALWorkEntryDueAtMs(entry: ResourceEntry): number {
    return Number(
        entry.dequeueAudit.nextTs?.epochMilliseconds ?? entry.audit.createdTs.toZonedDateTime('UTC').epochMilliseconds
    );
}

/**
 * Retained work is due now, retried work at its own `nextTs`, gated work no earlier than its owner's gate allows,
 * and an expired row is never advertised. A reserved row is advertised at its lease end only while the sweep that
 * recovers it may run: a closed sweep would leave every batch it started empty. A page that held more rows than it
 * returned and holds a due row answers `nowMs`: one status never hides the next. Each status's page holds each work
 * type's earliest live rows: the queue reads a `due` page past expired rows, so expired rows awaiting removal never
 * hide a due row or a lease that ends first, and the port keeps every type's page whole, so a gated type's rows,
 * rated later than their own next time, never take the place of another type's due row. A pending page reads past a
 * bounded number of expired rows (`resource-inbox-claim-order.ts`): where a work type's page stopped at that bound,
 * the due instant of the row it stopped at is the type's ready time as a row's would be, held by the owner's gate
 * alike, since a claim at that instant removes the expired rows in the way and the next scan reads on. Every status
 * is read in one scan, so the probe the engine runs on each round costs one round trip to storage.
 */
export async function readALWorkReadyAt(
    port: ALWorkQueuePort,
    input: ReadALWorkReadyAtInput
): Promise<number | undefined> {
    const scans = await port.readPages(
        AL_WORK_READINESS_STATUSES.map((status) => ({ status, maxToRead: input.pageSize }))
    );
    const readyTimesMs: number[] = [];
    for (const scan of scans) {
        const scanReadyTimesMs = computeALWorkScanReadyTimes(scan, input);
        if (scan.hasMoreEntries && scanReadyTimesMs.some((readyAtMs) => readyAtMs <= input.nowMs)) {
            return input.nowMs;
        }
        readyTimesMs.push(...scanReadyTimesMs);
    }
    return readyTimesMs.length === 0 ? undefined : Math.min(...readyTimesMs);
}

/** A ready time for each row the scan advertises and for each work type whose page stopped at its bound. */
function computeALWorkScanReadyTimes(scan: ALWorkPageScan, input: ReadALWorkReadyAtInput): number[] {
    const toHeldReadyAt = (readyAtMs: number, typeId: string) =>
        Math.max(readyAtMs, input.readHeldUntilMs(typeId) ?? readyAtMs);
    return [
        ...scan.entries
            .filter((entry) =>
                entry.audit.expiryTs.epochMilliseconds > input.nowMs &&
                !isALWorkLeaseSweepDeferred(entry, input.leaseSweeps)
            )
            .map((entry) => toHeldReadyAt(resolveALWorkEntryReadyAt(entry, input.leaseMs), entry.typeId)),
        ...[...scan.expiredBoundDueTsByType].map(([typeId, dueTs]) =>
            toHeldReadyAt(Number(dueTs.epochMilliseconds), typeId)
        )
    ];
}
