import type { Db, ResourceEntry } from './ResourceEntry.ts';

const ROW_ID = /^[1-9][0-9]*$/u;

/**
 * Whether the entry carries the row identity a numbering store gave it: PostgreSQL's `resource_inbox.ri_row_id`, or
 * the in-memory queue's counterpart, as decimal digits with no sign and no leading zero.
 */
export function hasResourceEntryRowId(entry: ResourceEntry): entry is ResourceEntry & { readonly db: Db; } {
    return entry.db !== undefined && ROW_ID.test(entry.db.id);
}
