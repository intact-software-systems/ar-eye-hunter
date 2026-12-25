import type { Group } from '@shared/api/group-types.ts';

const ARCHIVED_GROUP_LIFETIME_MS = 604_800_000;

/** Whether an archived temporary room has been archived for as long as it is kept. */
export function isArchivedGroupRetirementDue(
    group: Extract<Group, { status: 'archived'; }>,
    nowEpochMs: number
): boolean {
    return nowEpochMs - group.archived.atEpochMs >= ARCHIVED_GROUP_LIFETIME_MS;
}
