import type { Group } from '@shared/api/group-types.ts';

const ENDED_GROUP_LIFETIME_MS = 604_800_000;

export type EndedGroup = Extract<Group, { status: 'archived' | 'deleted'; }>;

/** Whether a temporary room that was archived, or deleted by its owner, has been so for as long as it is kept. */
export function isGroupRetirementDue(group: EndedGroup, nowEpochMs: number): boolean {
    const ended = group.status === 'deleted' ? group.deleted : group.archived;
    return nowEpochMs - ended.atEpochMs >= ENDED_GROUP_LIFETIME_MS;
}
