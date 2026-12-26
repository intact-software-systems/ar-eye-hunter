import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createAppInboxTestResilience } from '../rallar-system/app-inbox/test-support/app-inbox-resource-fixtures.ts';

export async function drainAppInbox<Result>(reader: InboxQueueReader, pending: Promise<Result>): Promise<Result> {
    let settled = false;
    const observed = pending.finally(() => {
        settled = true;
    });
    void observed.catch(() => {});
    while (!settled) {
        await reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
        await new Promise((resolve) => setTimeout(resolve, 2));
    }
    return await observed;
}
