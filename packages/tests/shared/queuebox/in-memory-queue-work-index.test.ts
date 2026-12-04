import type { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it } from 'vitest';

import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { InMemoryQueueWorkIndex } from '@shared/queuebox/in-memory-queue-work-index.ts';
import { EntityStatus, toKeyAsString, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import { createDueEntry, DUE_CREATED_AT, DUE_NOW, DUE_TYPE_ID, type DueEntryOptions } from './queue-due-order-store-cases.ts';

const PENDING_STATUSES = [EntityStatus.NEW, EntityStatus.RETRY];

/**
 * The index as the memory queue drives it: `write` is the queue's replace, which hands the index the entry it held
 * for the key, and `remove` its removal.
 */
class IndexedRows {
    readonly held = new Map<string, ResourceEntry>();
    readonly index: InMemoryQueueWorkIndex;

    constructor(index: InMemoryQueueWorkIndex) {
        this.index = index;
    }

    write(resourceId: string, options: DueEntryOptions): void {
        const entry = createDueEntry(resourceId, options);
        const key = toKeyAsString(entry.key);
        this.index.replace(key, this.held.get(key), entry);
        this.held.set(key, entry);
    }

    remove(resourceId: string): void {
        const key = toKeyAsString(createDueEntry(resourceId, { nextTs: undefined }).key);
        this.index.remove(key, this.held.get(key));
        this.held.delete(key);
    }

    /** The resource ids of the pending rows in due order, read as a `due` page reads them or as a claim at `now`. */
    readDue(nextTimeAtOrBefore: Temporal.Instant | null, statusIds: readonly EntityStatus[] = PENDING_STATUSES): string[] {
        const read = this.index.readDue({ typeIds: [DUE_TYPE_ID], statusIds, nextTimeAtOrBefore });
        return [...read].map((placement) => this.held.get(placement.key)!.key.resourceId);
    }
}

function createRows(): IndexedRows {
    return new IndexedRows(new InMemoryQueueWorkIndex());
}

describe('the memory queue index\'s due order', () => {
    it('reads rows by their next time, whatever order they arrived in', () => {
        const rows = createRows();
        rows.write('c', { nextTs: DUE_NOW.subtract({ seconds: 10 }) });
        rows.write('a', { nextTs: DUE_NOW.subtract({ seconds: 30 }) });
        rows.write('b', { nextTs: DUE_NOW.subtract({ seconds: 20 }) });

        expect(rows.readDue(null)).toEqual(['a', 'b', 'c']);
    });

    it('keeps a row replaced in place at its arrival among rows that tie, and puts a row removed and written again last', () => {
        // The entry map's insertion order is the tie order the sort this index replaced gave: a key written again
        // keeps its place in the map, a key deleted and set again goes to the end. All four rows tie on one next time.
        const rows = createRows();
        const nextTs = DUE_NOW.subtract({ seconds: 5 });
        for (const id of ['z-first', 'y-second', 'x-third', 'w-fourth']) {
            rows.write(id, { nextTs });
        }

        rows.write('z-first', { nextTs, attempts: 1 });
        rows.remove('y-second');
        rows.write('y-second', { nextTs });

        expect(rows.readDue(null)).toEqual(['z-first', 'x-third', 'w-fourth', 'y-second']);
    });

    it('re-places a row whose next time moves while its type and status stay', () => {
        // The key index returned early on an unchanged type and status; a due order that did so would leave a row
        // released as not ready, or retried with a new next time, at its old place.
        const rows = createRows();
        rows.write('a', { nextTs: DUE_NOW.subtract({ seconds: 30 }) });
        rows.write('b', { nextTs: DUE_NOW.subtract({ seconds: 20 }) });

        rows.write('a', { nextTs: DUE_NOW.subtract({ seconds: 10 }) });

        expect(rows.readDue(null)).toEqual(['b', 'a']);
    });

    it('moves a row that changes status to its new status at its first arrival', () => {
        const rows = createRows();
        const nextTs = DUE_NOW.subtract({ seconds: 5 });
        rows.write('a-reserved-first', { nextTs: undefined, status: EntityStatus.RESERVED });
        rows.write('b-retry', { nextTs, status: EntityStatus.RETRY });

        rows.write('a-reserved-first', { nextTs, status: EntityStatus.RETRY });

        expect({
            retry: rows.readDue(null, [EntityStatus.RETRY]),
            reserved: rows.readDue(null, [EntityStatus.RESERVED])
        }).toEqual({ retry: ['a-reserved-first', 'b-retry'], reserved: [] });
    });

    it('places a row with no next time by its creation instant among dated rows, across statuses', () => {
        const rows = createRows();
        rows.write('d-later', { nextTs: DUE_CREATED_AT.add({ seconds: 1 }), status: EntityStatus.RETRY });
        rows.write('b-undated', { nextTs: undefined });
        rows.write('c-tie', { nextTs: DUE_CREATED_AT, status: EntityStatus.RETRY });
        rows.write('a-earlier', { nextTs: DUE_CREATED_AT.subtract({ seconds: 1 }) });

        expect(rows.readDue(null)).toEqual(['a-earlier', 'b-undated', 'c-tie', 'd-later']);
    });

    it('a read bounded by a next time reads no dated row past it and every row with no next time', () => {
        // A claim takes a row with no next time whatever its creation instant, so a read that stopped at the first
        // row past the bound would lose the undated row created after it. The dated rows past the bound are the rows
        // a claim over a backlog of not-yet-due work must not walk.
        const rows = createRows();
        for (const [index, id] of ['later-0', 'later-1', 'later-2'].entries()) {
            rows.write(id, { nextTs: DUE_NOW.add({ seconds: 1 + index }) });
        }
        rows.write('at-bound', { nextTs: DUE_NOW });
        rows.write('undated-created-after', { nextTs: undefined, createdAt: DUE_NOW.add({ hours: 1 }) });

        expect(rows.readDue(DUE_NOW)).toEqual(['at-bound', 'undated-created-after']);
    });

    it('a copy and its source change apart', () => {
        // The queue copies the index for every batch it applies and keeps the copy only when the batch is applied.
        const rows = createRows();
        rows.write('a', { nextTs: DUE_NOW.subtract({ seconds: 30 }) });
        rows.write('b', { nextTs: DUE_NOW.subtract({ seconds: 20 }) });
        const copy = new IndexedRows(rows.index.clone());
        for (const [key, entry] of rows.held) {
            copy.held.set(key, entry);
        }

        copy.write('a', { nextTs: DUE_NOW.subtract({ seconds: 10 }) });
        copy.write('c', { nextTs: DUE_NOW.subtract({ seconds: 40 }) });
        rows.remove('b');

        expect({ source: rows.readDue(null), copy: copy.readDue(null) })
            .toEqual({ source: ['a'], copy: ['c', 'b', 'a'] });
    });
});

it('the memory queue keeps no whole-map due sort', () => {
    // The sort filtered and ordered every entry on each `due` page and each due claim; the index's due order is the
    // one reader now.
    expect('getDueOrderedEntries' in InMemoryQueueBox.prototype).toBe(false);
});
