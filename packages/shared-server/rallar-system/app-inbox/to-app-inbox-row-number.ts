import { hasResourceEntryRowId } from '@shared/queuebox/resource-entry-observations.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

/**
 * The number the inbox holds a command's row under: PostgreSQL's `resource_inbox.ri_row_id`, drawn one at a time from
 * `trans_inbox_seq` when the row's key is first inserted, and the in-memory queue's counterpart. A row keeps its
 * number through every attempt, and a request stored again over its own expired row keeps that row's number. Every
 * inbox row the store hands a handler carries one, so an entry without one is a broken store, never a caller's input.
 */
export function toAppInboxRowNumber(entry: ResourceEntry): number {
    const rowNumber = hasResourceEntryRowId(entry) ? Number(entry.db.id) : Number.NaN;
    if (!Number.isSafeInteger(rowNumber)) {
        throw new TypeError('AppInbox entry has no row number');
    }
    return rowNumber;
}
