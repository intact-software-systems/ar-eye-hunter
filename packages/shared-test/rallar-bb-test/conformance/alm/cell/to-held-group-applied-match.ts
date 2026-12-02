import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import type { RallarBlackBoxDistributedGroupRef } from '../../../distributed-run.ts';
import type { RallarBlackBoxTestWaitMatch } from '../../../rallar-black-box-test-contracts.ts';

/**
 * The page applied the room and holds it: a `held` application of the group, plus the `extra` fields a wait adds to
 * the same event. The bridged diagnostic names no connection, so the match names none.
 */
export function toHeldGroupAppliedMatch(
    group: RallarBlackBoxDistributedGroupRef,
    extra: Readonly<Record<string, ApiJsonValue>>
): RallarBlackBoxTestWaitMatch {
    return {
        kind: 'diagnostic',
        topic: 'rallar.browser.group_state.applied',
        payloadFields: {
            'data.change': 'held',
            'data.groupRef.applicationId': group.applicationId,
            'data.groupRef.workspaceId': group.workspaceId,
            'data.groupRef.groupId': group.groupId,
            ...extra
        }
    };
}
