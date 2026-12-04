import type { Temporal } from '@js-temporal/polyfill';

import type { InMemoryQueueWorkIndex } from '../in-memory-queue-work-index.ts';
import type { ResourceInboxWorkPage } from '../queue-box-types.ts';
import { toResourceEntrySnapshot } from '../resource-entry-observations.ts';
import { isExpiredResourceEntry, type EntityStatus, type ResourceEntry } from '../ResourceEntry.ts';

export namespace InMemoryQueueDueRead {
    /** The memory queue as one read sees it: its work index, its entry map and its clock's now. */
    export interface Source {
        readonly index: InMemoryQueueWorkIndex;
        readonly entries: ReadonlyMap<string, ResourceEntry>;
        readonly now: Temporal.Instant;
    }

    export interface Claim {
        readonly typeIds: ReadonlySet<string>;
        readonly statusIds: ReadonlySet<EntityStatus>;
    }
}

/** A `due` page: the earliest live rows of the request's type and status in due order, due yet or not. */
export function readInMemoryQueueDuePage(
    source: InMemoryQueueDueRead.Source,
    request: ResourceInboxWorkPage.Request
): ResourceInboxWorkPage {
    const entries: ResourceEntry[] = [];
    const read = { typeIds: [request.typeId], statusIds: [request.status], nextTimeAtOrBefore: null };
    for (const entry of readIndexedDueEntries(source, read)) {
        if (!isExpiredResourceEntry(entry, source.now)) {
            entries.push(toResourceEntrySnapshot(entry));
        }
        if (entries.length === request.maxToRead) {
            break;
        }
    }
    return { entries, nextCursor: null };
}

/**
 * A due claim's candidates, earliest first, read one at a time: the rows with no next time and the rows whose next
 * time has come. A row due later is never read, however many there are.
 */
export function readInMemoryQueueDueClaimEntries(
    source: InMemoryQueueDueRead.Source,
    claim: InMemoryQueueDueRead.Claim
): Iterable<ResourceEntry> {
    return readIndexedDueEntries(source, { ...claim, nextTimeAtOrBefore: source.now });
}

function* readIndexedDueEntries(
    source: InMemoryQueueDueRead.Source,
    read: InMemoryQueueWorkIndex.DueRead
): Generator<ResourceEntry> {
    for (const { key } of source.index.readDue(read)) {
        const entry = source.entries.get(key);
        if (entry !== undefined) {
            yield entry;
        }
    }
}
