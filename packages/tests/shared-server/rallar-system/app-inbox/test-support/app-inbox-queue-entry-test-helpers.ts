import { Temporal } from '@js-temporal/polyfill';
import { vi } from 'vitest';

import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createAppInboxTestResilience, type TestResourceInbox } from './app-inbox-resource-fixtures.ts';

export function groupPresenceFacts(
    facts: Readonly<{ input: Readonly<{ connectedAtEpochMs: number; }>; }>,
    generationId: string,
    connectedAtOffsetMs: number
): Readonly<{
    generationId: string;
    connectedAtEpochMs: number;
    expiresAtEpochMs: number;
}> {
    const connectedAtEpochMs = facts.input.connectedAtEpochMs + connectedAtOffsetMs;
    return {
        generationId,
        connectedAtEpochMs,
        expiresAtEpochMs: connectedAtEpochMs + 60_000
    };
}

export async function dequeueNext(reader: InboxQueueReader): Promise<void> {
    await reader.dequeueInbox(
        InboxQueueReader.INBOX_DEQUEUE_TYPES,
        createAppInboxTestResilience()
    );
}

export async function delayEntry(
    queue: TestResourceInbox,
    entry: ResourceEntry
): Promise<void> {
    await queue.enqueue({
        ...entry,
        status: EntityStatus.RETRY,
        dequeueAudit: {
            ...entry.dequeueAudit,
            // Later than any test moves its own clock ahead, so the entry stays delayed until it is released.
            nextTs: Temporal.Now.instant().add({ hours: 24 * 30 })
        }
    });
}

export async function releaseEntry(
    queue: TestResourceInbox,
    entry: ResourceEntry
): Promise<void> {
    await queue.enqueue({
        ...entry,
        status: EntityStatus.NEW,
        dequeueAudit: { ...entry.dequeueAudit, nextTs: undefined }
    });
}

export async function requireQueuedType(
    queue: TestResourceInbox,
    type: AppInboxType
): Promise<ResourceEntry> {
    const entry = (await queue.readEntries()).find((candidate) => readType(candidate) === type);
    if (!entry) {
        throw new Error(`Expected queued AppInbox type ${type}`);
    }
    return entry;
}

export async function waitForQueuedType(
    queue: TestResourceInbox,
    type: AppInboxType
): Promise<ResourceEntry> {
    return await vi.waitFor(async () => {
        const entry = (await queue.readEntries()).find((candidate) => readType(candidate) === type && candidate.status === EntityStatus.NEW);
        if (entry) {
            return entry;
        }
        throw new Error(`Expected queued AppInbox type ${type}`);
    }, { timeout: 2_000 });
}

export async function queuedTypes(
    queue: TestResourceInbox
): Promise<readonly AppInboxType[]> {
    return (await queue.readEntries()).map(readType);
}

function readType(entry: ResourceEntry): AppInboxType {
    const message = JSON.parse(entry.resource) as { payload: { resource: string; }; };
    return (JSON.parse(message.payload.resource) as { type: AppInboxType; }).type;
}
