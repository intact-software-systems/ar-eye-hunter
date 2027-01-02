import type { ResourceInboxTopicPrecedence } from '@shared/queuebox/queue-box-types.ts';

import { AppInboxType } from '../../app-inbox/app-inbox-contracts.ts';

/**
 * A room's waiting joins are written before the presence connects of its members, which otherwise take the room's turns
 * between them. A caller's group command claims in the context of its group and that caller, so the part before the
 * caller names the room.
 */
export const GROUP_JOIN_PRECEDENCE: ResourceInboxTopicPrecedence = {
    precedingTopicId: AppInboxType.GROUP_JOIN,
    waitingTopicId: AppInboxType.GROUP_PRESENCE_CONNECT,
    contextFamilyDelimiter: ':caller=',
    maxWaitMs: 15_000,
    precedingHoldMs: 10_000
};
