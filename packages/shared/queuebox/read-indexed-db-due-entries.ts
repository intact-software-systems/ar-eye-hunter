import type { Temporal } from '@js-temporal/polyfill';

import { readIndexedDbRequest, readIndexedDbTransaction } from '../persistence/indexed-db-request.ts';
import {
    decodeStoredResourceEntry,
    decodeStoredResourceEntryValue,
    type StoredResourceEntry
} from './indexed-db-queue-box-entry-codec.ts';
import { isStoredQueueEntryExpired } from './indexed-db-queue-box-entry.ts';
import { isResourceInboxTopicSelected } from './resource-inbox/is-resource-inbox-topic-selected.ts';
import {
    compareResourceEntriesByDue,
    RESOURCE_INBOX_MAX_EXPIRED_ROWS_READ_PAST
} from './resource-inbox/resource-inbox-claim-order.ts';
import { EntityStatus } from './ResourceEntry.ts';

/**
 * Rows one step reads at most, however many its caller asks for first, and the rows every step after the first asks
 * for: a read that goes on is passing rows it does not count.
 */
const INDEXED_DB_COUNTED_READ_MAX_PAGE_SIZE = 256;

/** `by-type-status-next-key`, the index that keeps the pending statuses in due order. */
export const INDEXED_DB_QUEUE_FAIRNESS_INDEX_NAME = 'by-type-status-next-key';

/**
 * An index that keeps one status's rows in due order, and the row field it orders them by after type and status:
 * `by-type-status-next-key`, a pending row keyed by type, status, due time and key; or, for RESERVED,
 * `by-type-status-start-key`, a reserved row keyed by type, status, reservation start and key. Every row the index
 * holds carries the field.
 */
export interface IndexedDbDueIndex {
    readonly index: IDBIndex;
    readonly orderField: 'fairnessDueEpochMs' | 'reservationStartEpochMs';
}

/** A place in a due index: the order value and key of a row read from it, whether or not it is still stored. */
export interface IndexedDbDuePosition {
    readonly orderValue: number;
    readonly keyString: string;
}

interface ReadNextIndexedDbDueEntriesInput {
    readonly dueIndex: IndexedDbDueIndex;
    readonly typeId: string;
    readonly status: EntityStatus;
    readonly dueAtOrBeforeEpochMs: number;
    readonly maxToRead: number;
    /** The place of the last row the caller read; absent, the read starts at the earliest row. */
    readonly after: IndexedDbDuePosition | undefined;
}

interface ReadIndexedDbDueEntriesInput {
    readonly db: IDBDatabase;
    readonly storeName: string;
    readonly typeIds: Iterable<string>;
    readonly statusIds: Iterable<EntityStatus>;
    /** The claim's clock: only a row due at or before it is read, and a row expired at it is read past. */
    readonly now: Temporal.Instant;
    /** A row with this many attempts is spent: read past, and never counted. */
    readonly maxAttempts: number;
    readonly maxToReadPerCombination: number;
    /** Absent permits every topic; a row of another topic is read past, uncounted, and not returned. */
    readonly allowedTopicIds: ReadonlySet<string> | undefined;
}

interface IndexedDbDueCombinationRead {
    readonly dueIndex: IndexedDbDueIndex;
    readonly typeId: string;
    readonly status: EntityStatus;
}

interface ReadCountedIndexedDbEntriesInput {
    /** The next rows in the read's order after `after`, or from the start when it is absent. */
    readonly readNext: (
        after: StoredResourceEntry | undefined,
        maxToRead: number
    ) => Promise<readonly StoredResourceEntry[]>;
    readonly maxToCount: number;
    /**
     * Rows the first step asks for: `maxToCount` where most rows count, more where a read expects to pass rows it
     * does not count.
     */
    readonly maxToReadFirst: number;
    /** Absent permits every topic; a row of another topic is read past, uncounted, and not returned. */
    readonly allowedTopicIds: ReadonlySet<string> | undefined;
    /** A row this refuses is returned but read past without counting against `maxToCount`. */
    readonly isCounted: (stored: StoredResourceEntry) => boolean;
    /**
     * Whether the row is one of the expired rows the read passes at most
     * `RESOURCE_INBOX_MAX_EXPIRED_ROWS_READ_PAST` of (`resource-inbox-claim-order.ts`); a read that keeps no such
     * bound refuses every row.
     */
    readonly isBounded: (stored: StoredResourceEntry) => boolean;
}

export interface CountedIndexedDbEntries {
    readonly entries: readonly StoredResourceEntry[];
    /** The last of `entries` when the read stopped at it for its bound of expired rows; null when it did not. */
    readonly boundEntry: StoredResourceEntry | null;
}

/**
 * The rows of one type and status in due order (`resource-inbox-claim-order.ts`), from the start or after a row
 * already read.
 */
export async function readNextIndexedDbDueEntries(
    input: ReadNextIndexedDbDueEntriesInput
): Promise<StoredResourceEntry[]> {
    const values = await readIndexedDbRequest(input.dueIndex.index.getAll(
        IDBKeyRange.bound(
            toIndexedDbDueReadLowerBound(input),
            [input.typeId, input.status, input.dueAtOrBeforeEpochMs, '\uffff'],
            input.after !== undefined
        ),
        input.maxToRead
    ));
    return values.map(decodeStoredResourceEntryValue);
}

function toIndexedDbDueReadLowerBound(input: ReadNextIndexedDbDueEntriesInput): IDBValidKey[] {
    return input.after === undefined
        ? [input.typeId, input.status, -Infinity]
        : [input.typeId, input.status, input.after.orderValue, input.after.keyString];
}

/** The place of a row read from `dueIndex`. */
export function toIndexedDbDuePosition(dueIndex: IndexedDbDueIndex, stored: StoredResourceEntry): IndexedDbDuePosition {
    const orderValue = stored[dueIndex.orderField];
    assertIndexedDbDueOrderValue(orderValue, dueIndex.orderField);
    return { orderValue, keyString: stored.keyString };
}

/** Every row a due index holds carries the index's order field, so a row read from it has one. */
function assertIndexedDbDueOrderValue(
    value: number | undefined,
    orderField: IndexedDbDueIndex['orderField']
): asserts value is number {
    if (value === undefined) {
        throw new Error(`A row read from a due index has no ${orderField}`);
    }
}

/** `by-type-status-next-key`, which keeps the pending statuses in due order. */
export function toIndexedDbPendingDueIndex(index: IDBIndex): IndexedDbDueIndex {
    return { index, orderField: 'fairnessDueEpochMs' };
}

/** `by-type-status-start-key`, which keeps RESERVED rows in due order. */
export function toIndexedDbReservedDueIndex(index: IDBIndex): IndexedDbDueIndex {
    return { index, orderField: 'reservationStartEpochMs' };
}

/**
 * A due claim's candidates: at most `maxToReadPerCombination` counted rows of each type and status, due at or before
 * `now`, from one readonly transaction, merged in due order. Only due rows are read, so none hides another. Each type
 * and status is read as far as its bound of expired rows (`resource-inbox-claim-order.ts`), and a row due after the
 * earliest row a read stopped at is left out.
 */
export async function readIndexedDbDueEntries(
    input: ReadIndexedDbDueEntriesInput
): Promise<readonly StoredResourceEntry[]> {
    const combinations = [...input.typeIds].flatMap((typeId) =>
        [...input.statusIds].map((status) => ({ typeId, status }))
    );
    if (combinations.length === 0 || input.allowedTopicIds?.size === 0) {
        return [];
    }
    const transaction = input.db.transaction(input.storeName, 'readonly');
    const reads = await readIndexedDbTransaction(transaction, async () => {
        const dueIndex = toIndexedDbPendingDueIndex(
            transaction.objectStore(input.storeName).index(INDEXED_DB_QUEUE_FAIRNESS_INDEX_NAME)
        );
        return await Promise.all(
            combinations.map((combination) => readIndexedDbDueCombination({ dueIndex, ...combination }, input))
        );
    });
    return toDueOrderedEntries(reads);
}

async function readIndexedDbDueCombination(
    combination: IndexedDbDueCombinationRead,
    input: ReadIndexedDbDueEntriesInput
): Promise<CountedIndexedDbEntries> {
    const dueAtOrBeforeEpochMs = Number(input.now.epochMilliseconds);
    const isExpired = (stored: StoredResourceEntry) => isStoredQueueEntryExpired(stored, input.now);
    return await readCountedIndexedDbEntries({
        readNext: (after, maxToRead) =>
            readNextIndexedDbDueEntries({
                ...combination,
                dueAtOrBeforeEpochMs,
                maxToRead,
                after: after && toIndexedDbDuePosition(combination.dueIndex, after)
            }),
        maxToCount: input.maxToReadPerCombination,
        maxToReadFirst: input.maxToReadPerCombination,
        allowedTopicIds: input.allowedTopicIds,
        // An expired row is swept by the claim's write and a spent row is never claimed: neither takes a due row's place.
        isCounted: (stored) => !isExpired(stored) && stored.dequeueAudit.attempts < input.maxAttempts,
        isBounded: isExpired
    });
}

/**
 * Reads on in steps until `maxToCount` counted rows, the end of the read or its bound of expired rows, and returns the
 * rows up to the last one it read. The rows it reads past are bounded only where `isBounded` counts them, and a page
 * never shrinks behind the rows read past.
 */
export async function readCountedIndexedDbEntries(
    input: ReadCountedIndexedDbEntriesInput
): Promise<CountedIndexedDbEntries> {
    const entries: StoredResourceEntry[] = [];
    let maxToRead = Math.min(input.maxToReadFirst, INDEXED_DB_COUNTED_READ_MAX_PAGE_SIZE);
    let counted = 0;
    let bounded = 0;
    let after: StoredResourceEntry | undefined = undefined;
    while (counted < input.maxToCount) {
        const page = await input.readNext(after, maxToRead);
        for (const stored of page) {
            if (counted === input.maxToCount) {
                return { entries, boundEntry: null };
            }
            if (!isResourceInboxTopicSelected(stored.key.topicId, input.allowedTopicIds)) {
                continue;
            }
            entries.push(stored);
            counted += input.isCounted(stored) ? 1 : 0;
            bounded += input.isBounded(stored) ? 1 : 0;
            if (bounded === RESOURCE_INBOX_MAX_EXPIRED_ROWS_READ_PAST) {
                return { entries, boundEntry: stored };
            }
        }
        if (page.length < maxToRead) {
            break;
        }
        after = page.at(-1);
        maxToRead = INDEXED_DB_COUNTED_READ_MAX_PAGE_SIZE;
    }
    return { entries, boundEntry: null };
}

/**
 * The rows of every read in due order, by a stable sort, so rows that tie keep the order they were read in; a row due
 * after the earliest row a read stopped at for its bound is left out.
 */
function toDueOrderedEntries(reads: readonly CountedIndexedDbEntries[]): readonly StoredResourceEntry[] {
    const toDecoded = (stored: StoredResourceEntry) => ({ stored, entry: decodeStoredResourceEntry(stored) });
    const [earliestBound] = reads
        .flatMap((read) => read.boundEntry === null ? [] : [toDecoded(read.boundEntry).entry])
        .sort(compareResourceEntriesByDue);
    return reads
        .flatMap((read) => read.entries.map(toDecoded))
        .filter(({ entry }) => earliestBound === undefined || compareResourceEntriesByDue(entry, earliestBound) <= 0)
        .sort((left, right) => compareResourceEntriesByDue(left.entry, right.entry))
        .map(({ stored }) => stored);
}

interface ReadFairnessStoredQueueEntriesInput {
    readonly allowedTopicIds?: ReadonlySet<string>;
    readonly db: IDBDatabase;
    readonly maxToScan: number;
    readonly overdueBeforeEpochMs: number;
    readonly storeName: string;
    readonly typeIds: readonly string[];
    /** Rows of these contexts are read past without counting against the scan budget. */
    readonly excludedContextIds: ReadonlySet<string> | undefined;
}

export async function readIndexedDbFairnessEntries(
    input: ReadFairnessStoredQueueEntriesInput
): Promise<ReadonlyMap<string, readonly StoredResourceEntry[]>> {
    const transaction = input.db.transaction(input.storeName, 'readonly');
    return await readIndexedDbTransaction(transaction, async () => {
        const dueIndex = toIndexedDbPendingDueIndex(
            transaction.objectStore(input.storeName).index(INDEXED_DB_QUEUE_FAIRNESS_INDEX_NAME)
        );
        const readNextRetry = (typeId: string, after: StoredResourceEntry | undefined) =>
            readNextIndexedDbDueEntries({
                dueIndex,
                typeId,
                status: EntityStatus.RETRY,
                dueAtOrBeforeEpochMs: input.overdueBeforeEpochMs,
                maxToRead: 1,
                after: after && toIndexedDbDuePosition(dueIndex, after)
            });
        const states = await Promise.all(input.typeIds.map(async (typeId) => ({
            typeId,
            entries: await readNextRetry(typeId, undefined)
        })));
        const isExcluded = (entry: StoredResourceEntry | undefined) => isFairnessEntryExcluded(entry, input);
        let scanned = input.typeIds.length - states.filter((state) => isExcluded(state.entries[0])).length;
        const active = new Set(states.filter((state) => state.entries.length > 0));
        while (scanned < input.maxToScan && active.size > 0) {
            const selected = [...active].reduce(earlierFairnessReadState);
            const next = await readNextRetry(selected.typeId, selected.entries.at(-1));
            if (next.length === 0) {
                scanned += 1;
                active.delete(selected);
                continue;
            }
            scanned += isExcluded(next[0]) ? 0 : 1;
            selected.entries.push(next[0]);
        }
        return new Map(states.map((state) => [state.typeId, state.entries.filter((entry) => !isExcluded(entry))]));
    });
}

/** An excluded context's row is read past for free, so the budget counts only rows a claim could take. */
function isFairnessEntryExcluded(
    entry: StoredResourceEntry | undefined,
    input: ReadFairnessStoredQueueEntriesInput
): boolean {
    return entry !== undefined && (input.excludedContextIds?.has(entry.key.contextId) === true ||
        !isResourceInboxTopicSelected(entry.key.topicId, input.allowedTopicIds));
}

interface FairnessReadState {
    readonly typeId: string;
    readonly entries: StoredResourceEntry[];
}

function earlierFairnessReadState(
    left: FairnessReadState,
    right: FairnessReadState
): FairnessReadState {
    const leftEntry = left.entries.at(-1)!;
    const rightEntry = right.entries.at(-1)!;
    const dueOrder = leftEntry.fairnessDueEpochMs! - rightEntry.fairnessDueEpochMs!;
    if (dueOrder !== 0) {
        return dueOrder < 0 ? left : right;
    }
    return indexedDB.cmp(leftEntry.keyString, rightEntry.keyString) <= 0 ? left : right;
}
