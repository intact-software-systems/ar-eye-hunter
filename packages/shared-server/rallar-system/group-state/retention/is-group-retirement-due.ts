import { readGroupRetentionState } from '@shared/api/group-retention.ts';
import type { Group } from '@shared/api/group-types.ts';
import { isGroupPurgeDue } from '../policy/group-lifecycle-policy.ts';

const ENDED_GROUP_LIFETIME_MS = 604_800_000;

/**
 * Whether the room's data goes and its name stays taken: a room at its purge time, and a temporary room that was
 * archived, or deleted by its owner, as long ago as such a room is kept.
 */
export function isGroupRetirementDue(group: Group, nowEpochMs: number): boolean {
    if (isGroupPurgeDue({ group, nowEpochMs })) {
        return true;
    }
    if (group.status === 'active' || readGroupRetentionState(group.metadata) === null) {
        return false;
    }
    const ended = group.status === 'deleted' ? group.deleted : group.archived;
    return nowEpochMs - ended.atEpochMs >= ENDED_GROUP_LIFETIME_MS;
}
