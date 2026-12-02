import type { Group, GroupMember } from '@shared/api/group-types.ts';

/** A group row and its member rows: all the principal audience reads of a group. */
export interface GroupStateMembership {
    readonly group: Group;
    readonly members: readonly GroupMember[];
}
