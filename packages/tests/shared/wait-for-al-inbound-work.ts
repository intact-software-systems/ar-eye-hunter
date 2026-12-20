import { expect, vi } from 'vitest';

import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import type { ALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import { computeALSessionLookAtMs } from '@shared/alm/inbound/session-conversation/compute-al-session-conversation.ts';
import { resolveALWorkEntryDueAtMs } from '@shared/alm/work/read-al-work-ready-at.ts';
import { IndexedDbQueueWriteConflictError } from '@shared/queuebox/indexed-db-queue-write-conflict-error.ts';
import type { QueueBoxResourceEntryRepository } from '@shared/queuebox/queue-box-types.ts';
import type { Key } from '@shared/queuebox/ResourceEntry.ts';
import { EntityStatus, NOT_COMPLETED_RETRYABLE_STATUSES } from '@shared/queuebox/ResourceEntry.ts';

/**
 * Inbound admission commits and returns; the work loop delivers on its own batch. Yielding once
 * past the microtask queue settles that batch for an in-memory store, under real or faked timers.
 */
export async function waitForALInboundWork(): Promise<void> {
    if (vi.isFakeTimers()) {
        await vi.advanceTimersByTimeAsync(0);
        return;
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
}

/** Delivery no longer runs inside admission: wait until every retained row reaches a terminal status. */
export async function waitForSettledALInboundWork(
    workQueue: QueueBoxResourceEntryRepository
): Promise<void> {
    await expect.poll(async () => {
        const entries = await Promise.all(
            (await workQueue.getAllKeys()).map((key) => workQueue.getItem(key))
        );
        return entries.every((entry) => entry === undefined || !NOT_COMPLETED_RETRYABLE_STATUSES.has(entry.status));
    }).toBe(true);
}

/** Wait until no retained row is claimed or due now: a row due later, such as a gap's renewal timer, may remain. */
export async function waitForALInboundWorkDueNowSettled(workQueue: QueueBoxResourceEntryRepository): Promise<void> {
    await expect.poll(async () => {
        const dueAtMs = await readInboundTestWorkDueAtMs(workQueue);
        return dueAtMs === undefined || dueAtMs > Date.now();
    }).toBe(true);
}

/** When the earliest unexpired row still to run comes due; a claimed row is due now, and nothing pending is none. */
export async function readInboundTestWorkDueAtMs(workQueue: QueueBoxResourceEntryRepository): Promise<number | undefined> {
    return await readEarliestWorkDueAtMs(workQueue, () => true);
}

/**
 * When the earliest unexpired row comes due after now: the next time a clock that moves only when something is due
 * may move to. A row due now that its lane does not claim, such as a delivery waiting on the one before it, is not it.
 */
export async function readInboundTestWorkDueLaterAtMs(workQueue: QueueBoxResourceEntryRepository): Promise<number | undefined> {
    const nowMs = Date.now();
    return await readEarliestWorkDueAtMs(workQueue, (dueAtMs) => dueAtMs > nowMs);
}

async function readEarliestWorkDueAtMs(
    workQueue: QueueBoxResourceEntryRepository,
    isCounted: (dueAtMs: number) => boolean
): Promise<number | undefined> {
    const nowMs = Date.now();
    let dueAtMs: number | undefined;
    for (const key of await readWorkKeys(workQueue)) {
        const row = await workQueue.getItem(key);
        if (
            row === undefined || row === null || !NOT_COMPLETED_RETRYABLE_STATUSES.has(row.status) ||
            row.audit.expiryTs.epochMilliseconds <= nowMs
        ) {
            continue;
        }
        const rowDueAtMs = row.status === EntityStatus.RESERVED ? nowMs : resolveALWorkEntryDueAtMs(row);
        if (isCounted(rowDueAtMs)) {
            dueAtMs = Math.min(dueAtMs ?? rowDueAtMs, rowDueAtMs);
        }
    }
    return dueAtMs;
}

/**
 * The session records a lane of one of `carriers` is due to look at now, as their text, or `undefined` for none. A look
 * is no row, so a run that reads rows alone misses it; a look that ran and changed nothing leaves the same text, which
 * tells a blocked look from one still to run.
 */
export async function readInboundTestDueLooks(
    admissionStore: Pick<ALInboundAdmissionStore, 'listConversations'>,
    carriers: readonly ALDeliveryCarrier[]
): Promise<string | undefined> {
    const nowMs = Date.now();
    const { conversations } = await admissionStore.listConversations(nowMs);
    const due = conversations.filter(({ conversation }) =>
        carriers.some((carrier) => (computeALSessionLookAtMs(conversation, carrier, nowMs) ?? Infinity) <= nowMs)
    );
    return due.length === 0 ? undefined : JSON.stringify(due);
}

/** The list deletes expired rows as it reads; a tab that wrote the same rows first makes it list again. */
async function readWorkKeys(workQueue: QueueBoxResourceEntryRepository): Promise<readonly Key[]> {
    try {
        return await workQueue.getAllKeys();
    }
    catch (error) {
        if (!(error instanceof IndexedDbQueueWriteConflictError)) {
            throw error;
        }
        return await readWorkKeys(workQueue);
    }
}
