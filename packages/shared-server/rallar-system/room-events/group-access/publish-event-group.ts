import type { Group } from '@shared/api/group-types.ts';
import { groupWrite } from '../../group-state/mutation/aggregate/compute-group-aggregate-mutation.ts';
import type { GroupMutationComputed } from '../../group-state/mutation/group-mutation-contracts.ts';
import { auditStamp } from '../../group-state/mutation/group-mutation-result.ts';
import type { RoomChangeRead } from './compute-event-room-change.ts';

export function publishEventGroup(
    { command, read, facts }: RoomChangeRead,
    group: Group,
    departure?: Parameters<typeof groupWrite>[0]['departure']
): GroupMutationComputed {
    return groupWrite({
        command,
        read,
        facts,
        departure,
        group: {
            ...group,
            snapshotVersion: group.snapshotVersion + 1,
            metadataVersion: group.metadataVersion + 1,
            updated: auditStamp(command, facts, undefined)
        },
        eventType: group.status === 'archived' ? 'group-archived' : 'group-updated'
    });
}
