import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

/**
 * The number the inbox gave a command's row when the row was inserted: PostgreSQL's `resource_inbox.ri_row_id`, drawn
 * one at a time from `trans_inbox_seq`, and the in-memory queue's counterpart. A row inserted later holds a greater
 * number on every API process, and a row keeps its number through every attempt.
 */
export function resolveAppInboxRowNumber(entry: ResourceEntry): number {
    const rowNumber = Number(entry.db?.id ?? Number.NaN);
    if (!Number.isSafeInteger(rowNumber) || rowNumber < 1) {
        throw new TypeError('AppInbox entry has no row number');
    }
    return rowNumber;
}
