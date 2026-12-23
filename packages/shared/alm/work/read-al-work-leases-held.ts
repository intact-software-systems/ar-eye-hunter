import { hasSameResourceEntryValue } from '../../queuebox/resource-entry-observations.ts';
import type { ALWorkLease, ALWorkQueuePort } from './al-work-queue-port.ts';

/**
 * Which of these leases the store still holds: each row is read, and its lease is held while the row is reserved
 * exactly as the lease names it. A renewal's answer does not say why it left a row out; a lease still held was
 * refused for its row's end, and any other was taken over, released or removed.
 */
export async function readALWorkLeasesHeld(
    port: Pick<ALWorkQueuePort, 'readEntry'>,
    leases: readonly ALWorkLease[]
): Promise<ReadonlySet<ALWorkLease>> {
    const rows = await Promise.all(leases.map((lease) => port.readEntry(lease.entry.key)));
    return new Set(leases.filter((lease, index) => {
        const row = rows[index];
        return row !== undefined && hasSameResourceEntryValue(row, lease.entry);
    }));
}
