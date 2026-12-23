import { Temporal } from '@js-temporal/polyfill';

import { EntityStatus, type ResourceEntry } from '../ResourceEntry.ts';

/**
 * The order a claim takes its rows in. A claim without RETRY takes them in creation order, because a store's row
 * identity or key order need not follow arrival; a claim with RETRY takes them in due order. Entries store their
 * creation time to the whole millisecond, so creation order is millisecond order. Rows created in one millisecond tie,
 * and a tie falls to insertion order in memory and in IndexedDB and to row id in PostgreSQL; row ids from different
 * connections need not follow arrival, so arrival within one millisecond is not ordered there.
 *
 * Due order, on every store: a row is due when it has no next time or its next time is at or before now; a row with no
 * next time is due at once. A `due` claim takes at most `maxToReserve` due rows, counted across every type and status
 * it names, the earliest first; a row that is not yet due is never read as a candidate in place of one that is. Where
 * an undated row falls among dated rows is each store's own: the IndexedDB and memory stores place it by its creation
 * instant, PostgreSQL before every dated row, and no caller may rely on either. Rows that tie fall to the store's own
 * order: insertion order in memory, key order within a type and status in IndexedDB, row id in PostgreSQL. A `due` work
 * page reads a type and status's rows in the same order, due yet or not, and reads past an expired row as a `due` claim
 * does: an expired row is not pending work, so it never takes a live row's place on the page. Expired means what the
 * store's claim means by it, at the store's own clock: the injected clock in memory and in IndexedDB, the database's
 * `now()` in PostgreSQL. A `key` page returns expired rows, for the cleanup that pages by key. A `due` page is
 * resumed by its cursor, which names a place in this order and not a row: the next page holds the rows after that
 * place as the store holds them then, so a row removed between two pages is not read, a row written behind the place
 * is, and a row written before it waits for the next read from the head (D1253).
 *
 * How many expired rows one read passes, in memory and in IndexedDB: at most `RESOURCE_INBOX_MAX_EXPIRED_ROWS_READ_PAST`
 * of one type and status. A `due` claim that has read past that many stops reading the type and status. It takes only
 * rows due at or before the earliest row it stopped at, so no later row is taken in place of one still unread behind
 * the bound, and it removes the expired rows it read, so the next claim reads on. A `due` page of NEW or RETRY rows
 * that has read past that many stops and names the due instant of the row it stopped at
 * (`ResourceInboxWorkPage.expiredBoundDueTs`): a page reads rows due or not and a claim only rows due by now, so the
 * instant is when a claim first removes every row in the way. Such a page also names the cursor that reads on past
 * the expired rows it passed, so a reader that pages is not held behind them. A row whose attempts are spent is read past by a claim
 * on every store without a count and is not removed; a `due` page returns it. PostgreSQL leaves expired rows out
 * inside its statements and deletes them on its own schedule: it has no such bound and names no instant.
 *
 * A `due` page of RESERVED rows reads them by reservation start on every store: a reservation's lease ends a lease
 * after its start, so for an owner whose leases are all one length the page holds the leases that end first. A tie
 * falls to the store's own order: insertion order in memory, key order in IndexedDB, which keeps the start to the
 * millisecond, and expiry then row id in PostgreSQL. A reserved row with no reservation start falls at its creation
 * instant in memory and in IndexedDB and after every started row in PostgreSQL. The page keeps no bound of expired
 * rows, as a page of any status but NEW and RETRY keeps none: no claim removes them, so it reads past every one. That
 * is a cost without a bound on every store: a page behind many expired reservations reads all of them in one call. In
 * PostgreSQL the cost is smaller but no more bounded: `expire_ts` follows `start_ts` in the page's index, so the
 * statement filters each expired entry inside the index without visiting its row, but it still steps over every one.
 * It lasts until the expiry sweep deletes them.
 *
 * IndexedDB differs from memory and PostgreSQL in three ways (D671), none of which a caller meets today. Its fairness
 * pass selects an undated RETRY row at its creation instant where the other stores leave it out; no writer produces
 * one, since a RETRY release requires a delay. A due claim reads only the statuses its due index holds, so a claim
 * naming RETRY with a non-pending status would read none of that status's undated rows; no caller names one. An
 * undated pending row whose creation instant is ahead of the store's clock is not read until the clock reaches it,
 * though this rule calls it due at once; only a writer whose clock runs ahead of the store's writes one.
 */
export type ResourceInboxClaimOrder = 'creation' | 'due';

/** The expired rows of one type and status a `due` claim or a `due` page reads past before it stops. */
export const RESOURCE_INBOX_MAX_EXPIRED_ROWS_READ_PAST = 256;

export function resolveResourceInboxClaimOrder(statusIds: ReadonlySet<EntityStatus>): ResourceInboxClaimOrder {
    return statusIds.has(EntityStatus.RETRY) ? 'due' : 'creation';
}

/**
 * A row's place in due order: its next time, or, when it has none, its creation instant. A reserved row's place is its
 * reservation start instead, or its creation instant when it has none.
 */
export function toResourceEntryDueInstant(entry: ResourceEntry): Temporal.Instant {
    return toResourceEntryDueTs(entry) ??
        Temporal.Instant.fromEpochMilliseconds(toCreatedAtEpochMs(entry.audit.createdTs));
}

function toResourceEntryDueTs(entry: ResourceEntry): Temporal.Instant | undefined {
    return entry.status === EntityStatus.RESERVED ? entry.dequeueAudit.startTs : entry.dequeueAudit.nextTs;
}

const NANOSECONDS_PER_MILLISECOND = 1_000_000n;
const UNREADABLE_CREATION_DUE_EPOCH_NANOSECONDS = BigInt(Number.MIN_SAFE_INTEGER);

/**
 * `toResourceEntryDueInstant` in epoch nanoseconds, for an order kept in numbers as rows are written. The memory store
 * holds whatever row it is given, so it holds an undated row whose creation time is not a time: no instant can be made
 * of it, and it is placed before every other row rather than refused.
 */
export function toResourceEntryDueEpochNanoseconds(entry: ResourceEntry): bigint {
    const dueTs = toResourceEntryDueTs(entry);
    if (dueTs !== undefined) {
        return dueTs.epochNanoseconds;
    }
    const createdAtMs = toCreatedAtEpochMs(entry.audit.createdTs);
    return Number.isInteger(createdAtMs)
        ? BigInt(createdAtMs) * NANOSECONDS_PER_MILLISECOND
        : UNREADABLE_CREATION_DUE_EPOCH_NANOSECONDS;
}

/** Due order as the IndexedDB and memory stores keep it: by `toResourceEntryDueInstant`; 0 on a tie. */
export function compareResourceEntriesByDue(left: ResourceEntry, right: ResourceEntry): number {
    return Temporal.Instant.compare(toResourceEntryDueInstant(left), toResourceEntryDueInstant(right));
}

/** The entries in creation order to the millisecond, ties kept in the order given. */
export function toCreationOrderedEntries<T>(
    entries: readonly T[],
    toCreatedTs: (entry: T) => Temporal.PlainDateTime
): T[] {
    return entries
        .map((entry) => ({ entry, createdAtMs: toCreatedAtEpochMs(toCreatedTs(entry)) }))
        .sort((left, right) => left.createdAtMs - right.createdAtMs)
        .map(({ entry }) => entry);
}

/** The creation time is stored as UTC wall time, so its fields read as UTC without building a zoned date. */
export function toCreatedAtEpochMs(createdTs: Temporal.PlainDateTime): number {
    return Date.UTC(
        createdTs.year,
        createdTs.month - 1,
        createdTs.day,
        createdTs.hour,
        createdTs.minute,
        createdTs.second,
        createdTs.millisecond
    );
}
