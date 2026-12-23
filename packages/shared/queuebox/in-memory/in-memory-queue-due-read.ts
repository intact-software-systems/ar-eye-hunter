import type { Temporal } from '@js-temporal/polyfill';

import type { ResourceInboxWorkPage } from '../queue-box-types.ts';
import { toResourceEntrySnapshot } from '../resource-entry-observations.ts';
import { isResourceInboxTopicSelected } from '../resource-inbox/is-resource-inbox-topic-selected.ts';
import {
    RESOURCE_INBOX_MAX_EXPIRED_ROWS_READ_PAST,
    toResourceEntryDueInstant
} from '../resource-inbox/resource-inbox-claim-order.ts';
import {
    isExpiredResourceEntry,
    NEW_AND_RETRY_STATUSES,
    type EntityStatus,
    type ResourceEntry
} from '../ResourceEntry.ts';
import { toInMemoryQueueWorkScopeId, type InMemoryQueueWorkIndex } from './in-memory-queue-work-index.ts';

/** The memory queue as one read sees it: its work index, its entry map and its clock's now. */
export interface InMemoryQueueDueReadSource {
    readonly index: InMemoryQueueWorkIndex;
    readonly entries: ReadonlyMap<string, ResourceEntry>;
    readonly now: Temporal.Instant;
}

export interface InMemoryQueueDueSelection {
    readonly typeIds: ReadonlySet<string>;
    readonly statusIds: ReadonlySet<EntityStatus>;
    /** Absent permits every topic; a row of another topic is read past, uncounted, and neither taken nor removed. */
    readonly allowedTopicIds: ReadonlySet<string> | undefined;
}

export interface InMemoryQueueDueClaim extends InMemoryQueueDueSelection {
    /** Removes an expired row the claim read past, before the claim reads its next row. */
    readonly removeExpired: (key: string) => void;
}

/**
 * A `due` page: the earliest live rows of the request's type and status in due order after the request's cursor, due
 * yet or not, as far as the page's bound of expired rows. Only a page of a status a claim reads keeps the bound: no
 * claim removes the expired rows of another. A page that is full or stopped at its bound names the last row it read
 * as its next cursor.
 */
export function readInMemoryQueueDuePage(
    source: InMemoryQueueDueReadSource,
    request: ResourceInboxWorkPage.Request
): ResourceInboxWorkPage {
    const entries: ResourceEntry[] = [];
    const read = {
        typeIds: [request.typeId],
        statusIds: [request.status],
        nextTimeAtOrBefore: null,
        after: request.cursor === null ? null : decodeInMemoryQueueDuePosition(request.cursor.position)
    };
    const maxExpiredCount = NEW_AND_RETRY_STATUSES.has(request.status)
        ? RESOURCE_INBOX_MAX_EXPIRED_ROWS_READ_PAST
        : Infinity;
    const toNextCursor = (last: InMemoryQueueWorkIndex.DuePosition): ResourceInboxWorkPage.Cursor => ({
        typeId: request.typeId,
        status: request.status,
        position: `${last.dueAtEpochNs}/${last.arrival}`
    });
    let expiredCount = 0;
    for (const placement of source.index.readDue(read)) {
        const entry = source.entries.get(placement.key)!;
        if (isExpiredResourceEntry(entry, source.now)) {
            expiredCount += 1;
            if (expiredCount === maxExpiredCount) {
                return {
                    entries,
                    nextCursor: toNextCursor(placement),
                    expiredBoundDueTs: toResourceEntryDueInstant(entry)
                };
            }
        }
        else {
            entries.push(toResourceEntrySnapshot(entry));
            if (entries.length === request.maxToRead) {
                return { entries, nextCursor: toNextCursor(placement), expiredBoundDueTs: null };
            }
        }
    }
    return { entries, nextCursor: null, expiredBoundDueTs: null };
}

/** A cursor this store did not issue is a caller's mistake. */
function decodeInMemoryQueueDuePosition(position: string): InMemoryQueueWorkIndex.DuePosition {
    const match = /^(-?\d+)\/(\d+)$/u.exec(position);
    if (match === null) {
        throw new TypeError('Memory queue due cursor requires a due instant and an arrival');
    }
    return { dueAtEpochNs: BigInt(match[1]), arrival: Number(match[2]) };
}

/**
 * A due claim's candidates, earliest first, read one at a time: the live rows with no next time and those whose next
 * time has come. A row due later is never read, however many there are. An expired row is removed as it is read
 * past, and the read ends at the row that makes its type and status's bound of expired rows
 * (`resource-inbox-claim-order.ts`): every row read before it is due no later, and the next claim reads on.
 */
export function* readInMemoryQueueDueClaimEntries(
    source: InMemoryQueueDueReadSource,
    claim: InMemoryQueueDueClaim
): Generator<ResourceEntry> {
    const expiredCounts = new Map<string, number>();
    const read = { typeIds: claim.typeIds, statusIds: claim.statusIds, nextTimeAtOrBefore: source.now, after: null };
    for (const { key } of source.index.readDue(read)) {
        const entry = source.entries.get(key);
        if (entry === undefined || !isResourceInboxTopicSelected(entry.key.topicId, claim.allowedTopicIds)) {
            continue;
        }
        if (!isExpiredResourceEntry(entry, source.now)) {
            yield entry;
            continue;
        }
        claim.removeExpired(key);
        const scopeId = toInMemoryQueueWorkScopeId(entry.typeId, entry.status);
        const expiredCount = (expiredCounts.get(scopeId) ?? 0) + 1;
        if (expiredCount === RESOURCE_INBOX_MAX_EXPIRED_ROWS_READ_PAST) {
            return;
        }
        expiredCounts.set(scopeId, expiredCount);
    }
}
