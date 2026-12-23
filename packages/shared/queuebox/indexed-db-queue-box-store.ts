import type { Temporal } from '@js-temporal/polyfill';

import {
    readIndexedDbRequest,
    readIndexedDbTransaction
} from '../persistence/indexed-db-request.ts';
import type { IndexedDbStoreDefinition } from '../persistence/open-indexed-db.ts';
import {
    decodeStoredResourceEntry,
    decodeStoredResourceEntryValue,
    type StoredResourceEntry
} from './indexed-db-queue-box-entry-codec.ts';
import { isStoredQueueEntryExpired } from './indexed-db-queue-box-entry.ts';
import type { ResourceInboxWorkPage } from './queue-box-types.ts';
import {
    INDEXED_DB_QUEUE_FAIRNESS_INDEX_NAME,
    readCountedIndexedDbEntries,
    readNextIndexedDbDueEntries,
    toIndexedDbDuePosition,
    toIndexedDbPendingDueIndex,
    toIndexedDbReservedDueIndex,
    type IndexedDbDueIndex,
    type IndexedDbDuePosition
} from './read-indexed-db-due-entries.ts';
import { isResourceInboxTopicSelected } from './resource-inbox/is-resource-inbox-topic-selected.ts';
import { toResourceEntryDueInstant } from './resource-inbox/resource-inbox-claim-order.ts';
import { EntityStatus, NEW_AND_RETRY_STATUSES, type ResourceEntryKeyString } from './ResourceEntry.ts';

interface ReadStoredQueueEntriesByTypesAndStatusesInput {
    readonly allowedTopicIds?: ReadonlySet<string>;
    readonly db: IDBDatabase;
    readonly storeName: string;
    readonly typeIds: Iterable<string>;
    readonly statusIds: Iterable<EntityStatus>;
    readonly maxToReadPerCombination: number;
}

interface ReadStoredQueueLeaseSweepEntriesInput {
    readonly db: IDBDatabase;
    readonly storeName: string;
    readonly typeIds: Iterable<string>;
    /** Absent permits every topic; a row of another topic is read past and not returned. */
    readonly allowedTopicIds: ReadonlySet<string> | undefined;
    readonly maxToCountPerType: number;
    /** Rows the first step asks for: more than the sweep takes, since most reservations it reads are live. */
    readonly maxToReadFirst: number;
    /** Whether the sweep can take the row: one it cannot is returned but read past without counting. */
    readonly isCounted: (stored: StoredResourceEntry) => boolean;
}

interface ReadStoredQueueWorkPagesInput {
    readonly db: IDBDatabase;
    readonly storeName: string;
    readonly requests: readonly ResourceInboxWorkPage.Request[];
    /** The store's clock: a `due` page reads past the rows expired at this instant. */
    readonly now: Temporal.Instant;
}

export interface StoredQueueWorkPage {
    readonly entries: readonly StoredResourceEntry[];
    /** The cursor position the next page reads on from; null when no row can follow the page. */
    readonly nextPosition: string | null;
    /** `ResourceInboxWorkPage.expiredBoundDueTs`. */
    readonly expiredBoundDueTs: Temporal.Instant | null;
}

interface ReadExpiredStoredQueueEntriesInput {
    readonly db: IDBDatabase;
    readonly storeName: string;
    readonly nowEpochMs: number;
    readonly maxToRead: number;
}

/** The resume position of a terminal-sweep page; `by-status-end` rows always carry both fields. */
interface CompletedStoredQueueEntryCursor {
    readonly endEpochMs: number;
    readonly keyString: string;
}

interface ReadCompletedStoredQueueEntriesAtOrBeforeInput {
    readonly db: IDBDatabase;
    readonly storeName: string;
    readonly status: EntityStatus;
    readonly endAtOrBeforeEpochMs: number;
    readonly maxToRead: number;
    readonly after?: CompletedStoredQueueEntryCursor;
}

interface ReadDeletableCompletedStoredQueueEntriesInput {
    readonly db: IDBDatabase;
    readonly storeName: string;
    readonly statusIds: Iterable<EntityStatus>;
    readonly endAtOrBeforeEpochMs: number;
    readonly maxToDelete: number;
    readonly maxPages: number;
    readonly isDeletable: (stored: StoredResourceEntry) => boolean;
}

interface ReadDeletableCompletedStoredQueueEntriesForStatusInput {
    readonly db: IDBDatabase;
    readonly storeName: string;
    readonly status: EntityStatus;
    readonly endAtOrBeforeEpochMs: number;
    readonly maxToDelete: number;
    readonly maxPages: number;
    readonly isDeletable: (stored: StoredResourceEntry) => boolean;
}

interface DeletableCompletedStoredQueueEntryScan {
    readonly deletable: readonly StoredResourceEntry[];
    readonly pagesRead: number;
}

const INDEXED_DB_QUEUE_WORK_INDEX_NAME = 'by-type-status-key';
/** Reserved rows only: no other row carries `reservationStartEpochMs`. */
const INDEXED_DB_QUEUE_RESERVATION_START_INDEX_NAME = 'by-type-status-start-key';
const INDEXED_DB_QUEUE_EXPIRY_INDEX_NAME = 'by-expiry';
const INDEXED_DB_QUEUE_STATUS_END_INDEX_NAME = 'by-status-end';
/** Rows read per terminal-sweep page; the caller budgets how many pages and deletions one run gets. */
const INDEXED_DB_QUEUE_COMPLETED_SWEEP_PAGE_SIZE = 256;

export function toIndexedDbQueueStoreDefinition(name: string): IndexedDbStoreDefinition<object> {
    return {
        name,
        keyPath: 'keyString',
        indexes: [
            {
                name: INDEXED_DB_QUEUE_FAIRNESS_INDEX_NAME,
                keyPath: ['typeId', 'status', 'fairnessDueEpochMs', 'keyString'],
                unique: false
            },
            {
                name: INDEXED_DB_QUEUE_WORK_INDEX_NAME,
                keyPath: ['typeId', 'status', 'keyString'],
                unique: false
            },
            {
                name: INDEXED_DB_QUEUE_RESERVATION_START_INDEX_NAME,
                keyPath: ['typeId', 'status', 'reservationStartEpochMs', 'keyString'],
                unique: false
            },
            {
                name: INDEXED_DB_QUEUE_EXPIRY_INDEX_NAME,
                keyPath: 'expiryEpochMs',
                unique: false
            },
            {
                name: INDEXED_DB_QUEUE_STATUS_END_INDEX_NAME,
                keyPath: ['status', 'endEpochMs', 'keyString'],
                unique: false
            }
        ]
    };
}

/**
 * Every request is answered exactly as a single-page read would, from one readonly transaction, so a
 * readiness scan across statuses and work types costs one round trip over one store snapshot. A `due` page reads
 * past the rows expired at `now`, as a due claim does, as far as its bound of expired rows.
 */
export async function readStoredQueueWorkPages(
    { db, storeName, requests, now }: ReadStoredQueueWorkPagesInput
): Promise<readonly StoredQueueWorkPage[]> {
    if (requests.length === 0) {
        return [];
    }
    const transaction = db.transaction(storeName, 'readonly');
    return await readIndexedDbTransaction(transaction, async () => {
        const store = transaction.objectStore(storeName);
        const indexes = {
            key: store.index(INDEXED_DB_QUEUE_WORK_INDEX_NAME),
            due: store.index(INDEXED_DB_QUEUE_FAIRNESS_INDEX_NAME),
            reservationStart: store.index(INDEXED_DB_QUEUE_RESERVATION_START_INDEX_NAME)
        };
        return await Promise.all(requests.map(async (request) =>
            request.order === 'key'
                ? await readStoredQueueKeyOrderPage(indexes.key, request)
                : await readStoredQueueDuePage(indexes, request, now)
        ));
    });
}

async function readStoredQueueKeyOrderPage(
    keyIndex: IDBIndex,
    request: ResourceInboxWorkPage.Request
): Promise<StoredQueueWorkPage> {
    const entries = await readStoredQueueKeyPage(keyIndex, request);
    return {
        entries,
        nextPosition: entries.length === request.maxToRead ? entries[entries.length - 1].keyString : null,
        expiredBoundDueTs: null
    };
}

interface StoredQueueWorkIndexes {
    readonly key: IDBIndex;
    readonly due: IDBIndex;
    readonly reservationStart: IDBIndex;
}

/**
 * A `due` page's live rows after the request's cursor: every pending row is in the due index and every reserved row in
 * the reservation-start index; a row of any other status has no next time, so it ties and keeps key order. Only a page
 * of pending rows keeps the bound of expired rows: no claim removes the expired rows of another status. A page that is
 * full or stopped at its bound names the last row it read as its next position.
 */
async function readStoredQueueDuePage(
    indexes: StoredQueueWorkIndexes,
    request: ResourceInboxWorkPage.Request,
    now: Temporal.Instant
): Promise<StoredQueueWorkPage> {
    const isExpired = (stored: StoredResourceEntry) => isStoredQueueEntryExpired(stored, now);
    const isLive = (stored: StoredResourceEntry) => !isExpired(stored);
    const isPending = NEW_AND_RETRY_STATUSES.has(request.status);
    const dueIndex = resolveStoredQueueDueIndex(indexes, request.status);
    const cursor = request.cursor === null ? undefined : decodeStoredQueueDuePosition(request.cursor.position);
    const readNext = dueIndex === undefined
        ? (after: StoredResourceEntry | undefined, maxToRead: number) =>
            readStoredQueueKeyPage(indexes.key, {
                ...request,
                maxToRead,
                cursor: toKeyPageCursor(request, after?.keyString ?? cursor?.keyString)
            })
        : (after: StoredResourceEntry | undefined, maxToRead: number) =>
            readNextIndexedDbDueEntries({
                dueIndex,
                typeId: request.typeId,
                status: request.status,
                dueAtOrBeforeEpochMs: Infinity,
                maxToRead,
                after: after === undefined ? cursor : toIndexedDbDuePosition(dueIndex, after)
            });
    const read = await readCountedIndexedDbEntries({
        readNext,
        maxToCount: request.maxToRead,
        maxToReadFirst: request.maxToRead,
        allowedTopicIds: undefined,
        isCounted: isLive,
        isBounded: (stored) => isPending && isExpired(stored)
    });
    const entries = read.entries.filter(isLive);
    const last = read.entries.at(-1);
    return {
        entries,
        nextPosition: last !== undefined && (entries.length === request.maxToRead || read.boundEntry !== null)
            ? JSON.stringify([dueIndex === undefined ? 0 : last[dueIndex.orderField], last.keyString])
            : null,
        expiredBoundDueTs: read.boundEntry === null
            ? null
            : toResourceEntryDueInstant(decodeStoredResourceEntry(read.boundEntry))
    };
}

/**
 * A cursor this store did not issue is a caller's mistake. A status no index orders ties every row at one due time, so
 * its position carries 0 and only its key is read.
 */
function decodeStoredQueueDuePosition(position: string): IndexedDbDuePosition {
    let decoded: unknown;
    try {
        decoded = JSON.parse(position);
    }
    catch {
        decoded = undefined;
    }
    if (!Array.isArray(decoded) || decoded.length !== 2) {
        throw new TypeError('IndexedDB queue due cursor requires a due time and a key');
    }
    const [orderValue, keyString]: unknown[] = decoded;
    if (typeof orderValue !== 'number' || !Number.isFinite(orderValue) || typeof keyString !== 'string') {
        throw new TypeError('IndexedDB queue due cursor requires a due time and a key');
    }
    return { orderValue, keyString };
}

/** The index that keeps a status in due order; undefined for a status no index orders, which keeps key order. */
function resolveStoredQueueDueIndex(
    indexes: StoredQueueWorkIndexes,
    status: EntityStatus
): IndexedDbDueIndex | undefined {
    if (NEW_AND_RETRY_STATUSES.has(status)) {
        return toIndexedDbPendingDueIndex(indexes.due);
    }
    return status === EntityStatus.RESERVED ? toIndexedDbReservedDueIndex(indexes.reservationStart) : undefined;
}

async function readStoredQueueKeyPage(
    keyIndex: IDBIndex,
    request: ResourceInboxWorkPage.Request
): Promise<StoredResourceEntry[]> {
    const values = await readIndexedDbRequest(keyIndex.getAll(toStoredQueueWorkPageRange(request), request.maxToRead));
    return values.map(decodeStoredResourceEntryValue);
}

function toKeyPageCursor(
    request: ResourceInboxWorkPage.Request,
    afterKeyString: string | undefined
): ResourceInboxWorkPage.Cursor | null {
    return afterKeyString === undefined
        ? null
        : { typeId: request.typeId, status: request.status, position: afterKeyString };
}

function toStoredQueueWorkPageRange(request: ResourceInboxWorkPage.Request): IDBKeyRange {
    const lower = request.cursor === null
        ? [request.typeId, request.status]
        : [request.typeId, request.status, request.cursor.position];
    return IDBKeyRange.bound(lower, [request.typeId, request.status, []], request.cursor !== null, true);
}

export async function readStoredQueueEntry(
    db: IDBDatabase,
    storeName: string,
    keyString: ResourceEntryKeyString
): Promise<StoredResourceEntry | undefined> {
    const entries = await readStoredQueueEntries(db, storeName, [keyString]);
    return entries.get(keyString);
}

export async function readStoredQueueEntries(
    db: IDBDatabase,
    storeName: string,
    keyStrings: readonly ResourceEntryKeyString[]
): Promise<ReadonlyMap<ResourceEntryKeyString, StoredResourceEntry>> {
    if (keyStrings.length === 0) {
        return new Map();
    }

    const transaction = db.transaction(storeName, 'readonly');
    const store = transaction.objectStore(storeName);
    const stored = await readIndexedDbTransaction(
        transaction,
        async () =>
            await Promise.all(
                keyStrings.map((key) => readStoredQueueEntryWithin(store, key))
            )
    );
    const entries = new Map<ResourceEntryKeyString, StoredResourceEntry>();
    for (const [index, entry] of stored.entries()) {
        if (entry !== undefined) {
            entries.set(keyStrings[index], entry);
        }
    }
    return entries;
}

/** One queue row from a store the caller already opened, so a session read joins its transaction. */
export async function readStoredQueueEntryWithin(
    store: IDBObjectStore,
    keyString: ResourceEntryKeyString
): Promise<StoredResourceEntry | undefined> {
    const value = await readIndexedDbRequest(store.get(keyString));
    if (value === undefined) {
        return undefined;
    }
    const entry = decodeStoredResourceEntryValue(value);
    if (entry.keyString !== keyString) {
        throw new TypeError('IndexedDB queue lookup returned a row for another key');
    }
    return entry;
}

/**
 * The candidate-gathering read for reservation: callers keep one flat list plus their unchanged
 * per-row predicate loop. Every typeId x status page is read from one readonly transaction, so a
 * claim over several work types costs one transaction rather than one per combination, and every
 * page in it observes the same store snapshot.
 */
export async function readStoredQueueEntriesByTypesAndStatuses(
    input: ReadStoredQueueEntriesByTypesAndStatusesInput
): Promise<readonly StoredResourceEntry[]> {
    const { db, storeName, typeIds, statusIds, maxToReadPerCombination } = input;
    const combinations = [...typeIds].flatMap((typeId) => [...statusIds].map((status) => ({ typeId, status })));
    if (combinations.length === 0) {
        return [];
    }
    const transaction = db.transaction(storeName, 'readonly');
    const pages = await readIndexedDbTransaction(transaction, async () => {
        const index = transaction.objectStore(storeName).index(INDEXED_DB_QUEUE_WORK_INDEX_NAME);
        return await Promise.all(
            combinations.map(({ typeId, status }) =>
                readSelectedStoredQueueEntries(index, {
                    typeId,
                    status,
                    maxToRead: maxToReadPerCombination,
                    allowedTopicIds: input.allowedTopicIds
                })
            )
        );
    });
    return pages.flat();
}

/**
 * A lease sweep's candidates: each type's reserved rows in key order, from one readonly transaction, read on in pages
 * until `maxToCountPerType` rows the sweep can take are read or the type's rows end, so the row a sweep can take is
 * found however many it cannot take sort before it.
 */
export async function readStoredQueueLeaseSweepEntries(
    input: ReadStoredQueueLeaseSweepEntriesInput
): Promise<readonly StoredResourceEntry[]> {
    const requests = [...input.typeIds].map((typeId): ResourceInboxWorkPage.Request => ({
        typeId,
        status: EntityStatus.RESERVED,
        maxToRead: input.maxToReadFirst,
        order: 'key',
        cursor: null
    }));
    if (requests.length === 0 || input.allowedTopicIds?.size === 0) {
        return [];
    }
    const transaction = input.db.transaction(input.storeName, 'readonly');
    const reads = await readIndexedDbTransaction(transaction, async () => {
        const index = transaction.objectStore(input.storeName).index(INDEXED_DB_QUEUE_WORK_INDEX_NAME);
        return await Promise.all(requests.map((request) =>
            readCountedIndexedDbEntries({
                readNext: (after, maxToRead) =>
                    readStoredQueueKeyPage(index, {
                        ...request,
                        maxToRead,
                        cursor: toKeyPageCursor(request, after?.keyString)
                    }),
                maxToCount: input.maxToCountPerType,
                maxToReadFirst: input.maxToReadFirst,
                allowedTopicIds: input.allowedTopicIds,
                isCounted: input.isCounted,
                isBounded: () => false
            })
        ));
    });
    return reads.flatMap((read) => read.entries);
}

export async function readExpiredStoredQueueEntries(
    input: ReadExpiredStoredQueueEntriesInput
): Promise<readonly StoredResourceEntry[]> {
    const { db, storeName, nowEpochMs, maxToRead } = input;
    const transaction = db.transaction(storeName, 'readonly');
    const range = IDBKeyRange.upperBound(nowEpochMs);
    const values = await readIndexedDbTransaction(
        transaction,
        async () =>
            await readIndexedDbRequest(
                transaction.objectStore(storeName).index(INDEXED_DB_QUEUE_EXPIRY_INDEX_NAME).getAll(range, maxToRead)
            )
    );
    return values.map(decodeStoredResourceEntryValue);
}

/** One page of terminal rows ordered by end timestamp then key, resuming after the cursor row. */
async function readCompletedStoredQueueEntriesAtOrBefore(
    input: ReadCompletedStoredQueueEntriesAtOrBeforeInput
): Promise<readonly StoredResourceEntry[]> {
    const { db, storeName, status, endAtOrBeforeEpochMs, maxToRead, after } = input;
    const lower = after === undefined
        ? [status, Number.MIN_SAFE_INTEGER, '']
        : [status, after.endEpochMs, after.keyString];
    const range = IDBKeyRange.bound(
        lower,
        [status, endAtOrBeforeEpochMs, []],
        after !== undefined
    );
    const transaction = db.transaction(storeName, 'readonly');
    const values = await readIndexedDbTransaction(
        transaction,
        async () =>
            await readIndexedDbRequest(
                transaction.objectStore(storeName).index(INDEXED_DB_QUEUE_STATUS_END_INDEX_NAME).getAll(
                    range,
                    maxToRead
                )
            )
    );
    return values.map(decodeStoredResourceEntryValue);
}

/** A row read back from `by-status-end` is indexed by its end timestamp, so a null one is corrupt. */
function toCompletedStoredQueueEntryCursor(stored: StoredResourceEntry): CompletedStoredQueueEntryCursor {
    if (stored.endEpochMs === null) {
        throw new TypeError('IndexedDB terminal sweep row carries no end timestamp');
    }
    return { endEpochMs: stored.endEpochMs, keyString: stored.keyString };
}

async function readDeletableCompletedStoredQueueEntriesForStatus(
    input: ReadDeletableCompletedStoredQueueEntriesForStatusInput
): Promise<DeletableCompletedStoredQueueEntryScan> {
    const deletable: StoredResourceEntry[] = [];
    let after: CompletedStoredQueueEntryCursor | undefined = undefined;
    let pagesRead = 0;
    while (deletable.length < input.maxToDelete && pagesRead < input.maxPages) {
        const page = await readCompletedStoredQueueEntriesAtOrBefore({
            db: input.db,
            storeName: input.storeName,
            status: input.status,
            endAtOrBeforeEpochMs: input.endAtOrBeforeEpochMs,
            maxToRead: INDEXED_DB_QUEUE_COMPLETED_SWEEP_PAGE_SIZE,
            after
        });
        pagesRead += 1;
        for (const stored of page) {
            if (deletable.length < input.maxToDelete && input.isDeletable(stored)) {
                deletable.push(stored);
            }
        }
        if (page.length < INDEXED_DB_QUEUE_COMPLETED_SWEEP_PAGE_SIZE) {
            break;
        }
        after = toCompletedStoredQueueEntryCursor(page[page.length - 1]);
    }
    return { deletable, pagesRead };
}

/**
 * Rows the caller keeps never consume the deletion budget, so a terminal status crowded with
 * retained rows cannot starve the sweep: paging continues past them until maxToDelete deletable
 * rows are collected, the range is exhausted, or the run's page budget is spent.
 */
export async function readDeletableCompletedStoredQueueEntries(
    input: ReadDeletableCompletedStoredQueueEntriesInput
): Promise<readonly StoredResourceEntry[]> {
    const deletable: StoredResourceEntry[] = [];
    let remainingPages = input.maxPages;
    for (const status of input.statusIds) {
        if (deletable.length >= input.maxToDelete || remainingPages <= 0) {
            break;
        }
        const scan = await readDeletableCompletedStoredQueueEntriesForStatus({
            db: input.db,
            storeName: input.storeName,
            status,
            endAtOrBeforeEpochMs: input.endAtOrBeforeEpochMs,
            maxToDelete: input.maxToDelete - deletable.length,
            maxPages: remainingPages,
            isDeletable: input.isDeletable
        });
        deletable.push(...scan.deletable);
        remainingPages -= scan.pagesRead;
    }
    return deletable;
}

interface SelectedStoredQueueRead {
    readonly typeId: string;
    readonly status: EntityStatus;
    readonly maxToRead: number;
    readonly allowedTopicIds: ReadonlySet<string> | undefined;
}

async function readSelectedStoredQueueEntries(
    index: IDBIndex,
    selection: SelectedStoredQueueRead
): Promise<readonly StoredResourceEntry[]> {
    const { typeId, status, maxToRead, allowedTopicIds } = selection;
    if (allowedTopicIds?.size === 0) {
        return [];
    }
    const entries: StoredResourceEntry[] = [];
    const pageSize = Math.min(maxToRead, 256);
    let after: string | undefined;
    do {
        const lower = after === undefined ? [typeId, status] : [typeId, status, after];
        const values = await readIndexedDbRequest(index.getAll(
            IDBKeyRange.bound(lower, [typeId, status, []], after !== undefined),
            pageSize
        ));
        const page = values.map(decodeStoredResourceEntryValue);
        for (const entry of page) {
            if (isResourceInboxTopicSelected(entry.key.topicId, allowedTopicIds)) {
                entries.push(entry);
            }
        }
        if (page.length < pageSize || entries.length >= maxToRead) {
            return entries.slice(0, maxToRead);
        }
        after = page[page.length - 1].keyString;
    }
    while (true);
}
