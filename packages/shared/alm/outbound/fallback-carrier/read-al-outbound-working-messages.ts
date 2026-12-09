import type { QueueBoxResourceEntryRepository, ResourceInboxWorkPage } from '../../../queuebox/queue-box-types.ts';
import {
    NOT_COMPLETED_RETRYABLE_STATUSES,
    type EntityStatus,
    type ResourceEntry
} from '../../../queuebox/ResourceEntry.ts';
import { readALAdmissionVerdict, type ALAdmissionCorruptionError } from '../../al-admission-decoder.ts';
import { readALOutboundWorkMessageReference } from '../admission/al-outbound-admission-effect-store.ts';
import { AL_OUTBOUND_WORK_PAGE_SIZE, toALOutboundWorkType } from '../al-outbound-work-entry.ts';

/** The msgIds of the pair whose own sending still has work to run, and each work row the read refused. */
export interface ALOutboundWorkingMessages {
    readonly working: ReadonlySet<string>;
    readonly refused: readonly ALAdmissionCorruptionError[];
}

/**
 * The msgIds of the pair whose own sending still has work to run: each one a `send-prepared` or `admit-message` row of
 * the pair's work names while it is new, retrying or reserved. A row of a send that completed stays retained as
 * completed, and names nothing here. A row whose message reference is refused names nothing either, and is returned
 * among the refused; every other row is still read.
 */
export async function readALOutboundWorkingMessages(
    queue: QueueBoxResourceEntryRepository,
    namespace: string
): Promise<ALOutboundWorkingMessages> {
    const typeId = toALOutboundWorkType(namespace);
    const pages = await Promise.all(
        [...NOT_COMPLETED_RETRYABLE_STATUSES].map((status) => readALOutboundWorkStatusRows(queue, typeId, status))
    );
    const references = await Promise.all(
        pages.flat().map((entry) => readALAdmissionVerdict(() => readALOutboundWorkMessageReference(entry) ?? null))
    );
    return {
        working: new Set(references.flatMap((reference) => reference.right ? [reference.right.msgId] : [])),
        refused: references.flatMap((reference) => reference.left ?? [])
    };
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
