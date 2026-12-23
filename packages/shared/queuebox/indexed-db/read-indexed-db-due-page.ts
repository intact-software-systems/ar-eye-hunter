import type { Temporal } from '@js-temporal/polyfill';

import { decodeStoredResourceEntry, type StoredResourceEntry } from '../indexed-db-queue-box-entry-codec.ts';
import { isStoredQueueEntryExpired } from '../indexed-db-queue-box-entry.ts';
import type { StoredQueueWorkPage } from '../indexed-db-queue-box-store.ts';
import type { ResourceInboxWorkPage } from '../queue-box-types.ts';
import {
    readCountedIndexedDbEntries,
    readNextIndexedDbDueEntries,
    toIndexedDbDuePosition,
    type IndexedDbDueIndex,
    type IndexedDbDuePosition
} from '../read-indexed-db-due-entries.ts';
import { toResourceEntryDueInstant } from '../resource-inbox/resource-inbox-claim-order.ts';
import { NEW_AND_RETRY_STATUSES } from '../ResourceEntry.ts';

interface ReadIndexedDbDuePageInput {
    readonly request: ResourceInboxWorkPage.Request;
    readonly now: Temporal.Instant;
    /** The index that keeps the request's status in due order; undefined for a status no index orders. */
    readonly dueIndex: IndexedDbDueIndex | undefined;
    /** The status's rows in key order after a key, for a status no index orders. */
    readonly readKeyPage: (afterKeyString: string | undefined, maxToRead: number) => Promise<StoredResourceEntry[]>;
}

/**
 * A `due` page's live rows after the request's cursor: every pending row is in the due index and every reserved row in
 * the reservation-start index; a row of any other status has no next time, so it ties and keeps key order. Only a page
 * of pending rows keeps the bound of expired rows: no claim removes the expired rows of another status. A page that is
 * full or stopped at its bound names the last row it read as its next position.
 */
export async function readIndexedDbDuePage(input: ReadIndexedDbDuePageInput): Promise<StoredQueueWorkPage> {
    const { request, now } = input;
    const isExpired = (stored: StoredResourceEntry) => isStoredQueueEntryExpired(stored, now);
    const isLive = (stored: StoredResourceEntry) => !isExpired(stored);
    const isPending = NEW_AND_RETRY_STATUSES.has(request.status);
    const order = resolveIndexedDbDuePageOrder(input);
    const cursor = request.cursor === null ? undefined : decodeIndexedDbDuePagePosition(request.cursor.position);
    const read = await readCountedIndexedDbEntries({
        readNext: (after, maxToRead) =>
            order.readAfter(after === undefined ? cursor : order.toPosition(after), maxToRead),
        maxToCount: request.maxToRead,
        maxToReadFirst: request.maxToRead,
        allowedTopicIds: undefined,
        isCounted: isLive,
        isBounded: (stored) => isPending && isExpired(stored)
    });
    const entries = read.entries.filter(isLive);
    const last = read.entries.at(-1);
    const hasNext = last !== undefined && (entries.length === request.maxToRead || read.boundEntry !== null);
    return {
        entries,
        nextPosition: hasNext ? encodeIndexedDbDuePagePosition(order.toPosition(last)) : null,
        expiredBoundDueTs: read.boundEntry === null
            ? null
            : toResourceEntryDueInstant(decodeStoredResourceEntry(read.boundEntry))
    };
}

interface IndexedDbDuePageOrder {
    readonly toPosition: (stored: StoredResourceEntry) => IndexedDbDuePosition;
    readonly readAfter: (after: IndexedDbDuePosition | undefined, maxToRead: number) => Promise<StoredResourceEntry[]>;
}

/** A status no index orders ties every row at one due time, so its position carries 0 and only its key is read. */
function resolveIndexedDbDuePageOrder(
    { request, dueIndex, readKeyPage }: ReadIndexedDbDuePageInput
): IndexedDbDuePageOrder {
    if (dueIndex === undefined) {
        return {
            toPosition: (stored) => ({ orderValue: 0, keyString: stored.keyString }),
            readAfter: (after, maxToRead) => readKeyPage(after?.keyString, maxToRead)
        };
    }
    return {
        toPosition: (stored) => toIndexedDbDuePosition(dueIndex, stored),
        readAfter: (after, maxToRead) =>
            readNextIndexedDbDueEntries({
                dueIndex,
                typeId: request.typeId,
                status: request.status,
                dueAtOrBeforeEpochMs: Infinity,
                maxToRead,
                after
            })
    };
}

/** The position a `due` page's cursor carries: the order value and key of the last row the page read. */
function encodeIndexedDbDuePagePosition(position: IndexedDbDuePosition): string {
    return `${position.orderValue}/${position.keyString}`;
}

/** A cursor this store did not issue is a caller's mistake. */
function decodeIndexedDbDuePagePosition(position: string): IndexedDbDuePosition {
    const match = /^(-?\d+(?:\.\d+)?)\/(.*)$/su.exec(position);
    if (match === null) {
        throw new TypeError('IndexedDB queue due cursor requires a due time and a key');
    }
    return { orderValue: Number(match[1]), keyString: match[2] };
}
