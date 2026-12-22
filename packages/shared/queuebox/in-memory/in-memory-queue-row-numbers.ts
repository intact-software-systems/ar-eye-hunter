import type { ResourceEntry } from '../ResourceEntry.ts';

/**
 * Numbers an in-memory queue's rows as PostgreSQL's one-at-a-time `trans_inbox_seq` numbers `resource_inbox.ri_row_id`:
 * a row takes its number once, when its key is first stored, and keeps it through every later write, so numbers rise
 * strictly in insert order.
 */
export class InMemoryQueueRowNumbers {
    private lastRowNumber = 0;

    /** The entry as the row it is stored as: its own number, else the stored row's, else the next one. */
    toNumberedEntry(entry: ResourceEntry, stored: ResourceEntry | undefined): ResourceEntry {
        const db = entry.db ?? stored?.db ?? { id: String(this.lastRowNumber + 1) };
        // A row restored with its number keeps every later row above it.
        this.lastRowNumber = Math.max(this.lastRowNumber, Number(db.id) || 0);
        return entry.db === db ? entry : { ...entry, db };
    }
}

/**
 * A caller that observed an entry without the row number the store gave it observed the stored row: it holds no
 * number that could name another row. One that carries a number is compared by it.
 */
export function toObservedStoredRow(observed: ResourceEntry, stored: ResourceEntry | undefined): ResourceEntry {
    return observed.db === undefined && stored?.db !== undefined ? { ...observed, db: stored.db } : observed;
}
