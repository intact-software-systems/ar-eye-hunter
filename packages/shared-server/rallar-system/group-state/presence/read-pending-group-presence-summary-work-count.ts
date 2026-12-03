import type { GroupRef } from '@shared/api/group-types.ts';
import {
    GROUP_PRESENCE_SUMMARY_TOPIC,
    toGroupPresenceSummaryQueueContextId
} from '@shared/queuebox/GroupPresenceSummaryEntryContract.ts';

export interface PendingGroupPresenceSummaryWorkReader {
    /** The live NEW, RETRY and RESERVED rows of one topic and context; zero when there are none. */
    countPendingByTopicAndContextId(topicId: string, contextId: string): Promise<number>;
}

/**
 * How many of the group's presence-summary rows the queue will still attempt: waiting, in a retry's backoff, or
 * executing. A row that exhausted its attempts or expired is settled for the queue and is not counted.
 *
 * One unbounded count per formation read. On PostgreSQL its cost grows with the group's stored summary rows, completed
 * ones included until they expire (`resource_inbox_unique_k` on the context and topic), and the planner may intersect
 * that with the queue's pending rows by status (`resource_inbox_ix`); no index is added for it.
 */
export async function readPendingGroupPresenceSummaryWorkCount(
    reader: PendingGroupPresenceSummaryWorkReader,
    groupRef: GroupRef
): Promise<number> {
    return await reader.countPendingByTopicAndContextId(
        GROUP_PRESENCE_SUMMARY_TOPIC,
        toGroupPresenceSummaryQueueContextId(groupRef)
    );
}
