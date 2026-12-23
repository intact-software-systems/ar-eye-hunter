import { hasResourceEntryRowId } from '../resource-entry-observations.ts';
import type { ResourceEntry } from '../ResourceEntry.ts';

/**
 * Numbers an in-memory queue's rows as PostgreSQL's one-at-a-time `trans_inbox_seq` numbers `resource_inbox.ri_row_id`:
 * the store alone numbers a row, when its key is first stored, and the row keeps that number through every later
 * write while its key stays stored. A number a caller sends with an entry is never used, as an insert or update of
 * `resource_inbox` never takes one.
 */
export class InMemoryQueueRowNumbers {
    private lastRowNumber = 0;

    /** The entry as the row it is stored as: under the stored row's number, else under the next one. */
    toNumberedEntry(entry: ResourceEntry, stored: ResourceEntry | undefined): ResourceEntry {
        if (stored?.db !== undefined) {
            return { ...entry, db: stored.db };
        }
        this.lastRowNumber += 1;
        return { ...entry, db: { id: String(this.lastRowNumber) } };
    }
}

/**
 * An observation a write is guarded by names the row it saw by the number the store gave it, as PostgreSQL's
 * replace, renewal and release require; one without a number is a caller's mistake, never a match. Every compare then
 * uses the one rule of `hasSameResourceEntryValue`, the number included.
 */
export function assertObservedRowNumber(observed: ResourceEntry): void {
    if (!hasResourceEntryRowId(observed)) {
        throw new TypeError(`Queue observation has no valid row number: ${JSON.stringify(observed.key)}`);
    }
}
