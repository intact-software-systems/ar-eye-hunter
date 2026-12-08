import type { QueueBoxResourceEntryRepository, ResourceInboxWorkPage } from '../../../queuebox/queue-box-types.ts';
import {
    NOT_COMPLETED_RETRYABLE_STATUSES,
    type EntityStatus,
    type ResourceEntry
} from '../../../queuebox/ResourceEntry.ts';
import { readALOutboundWorkMessageReference } from '../admission/al-outbound-admission-effect-store.ts';
import { AL_OUTBOUND_WORK_PAGE_SIZE, toALOutboundWorkType } from '../al-outbound-work-entry.ts';

/**
 * The msgIds of the pair whose own sending still has work to run: each one a `send-prepared` or `admit-message` row of
 * the pair's work names while it is new, retrying or reserved. A row of a send that completed stays retained as
 * completed, and names nothing here.
 */
export async function readALOutboundWorkingMessages(
    queue: QueueBoxResourceEntryRepository,
    namespace: string
): Promise<ReadonlySet<string>> {
    const typeId = toALOutboundWorkType(namespace);
    const pages = await Promise.all(
        [...NOT_COMPLETED_RETRYABLE_STATUSES].map((status) => readALOutboundWorkStatusRows(queue, typeId, status))
    );
    const working = new Set<string>();
    for (const entry of pages.flat()) {
        const reference = readALOutboundWorkMessageReference(entry);
        if (reference !== undefined) {
            working.add(reference.msgId);
        }
    }
    return working;
}

async function readALOutboundWorkStatusRows(
    queue: QueueBoxResourceEntryRepository,
    typeId: string,
    status: EntityStatus
): Promise<readonly ResourceEntry[]> {
    const rows: ResourceEntry[] = [];
    let cursor: ResourceInboxWorkPage.Cursor | null = null;
    do {
        const page = await queue.readWorkPage({
            typeId,
            status,
            maxToRead: AL_OUTBOUND_WORK_PAGE_SIZE,
            order: 'key',
            cursor
        });
        rows.push(...page.entries);
        cursor = page.nextCursor;
    }
    while (cursor !== null);
    return rows;
}
