import { toGroupDirectoryListing } from '@shared/api/group-directory/group-directory-listing.ts';
import type { GroupPolicyResult } from '@shared/api/group-policy-types.ts';
import type { Group, GroupMember } from '@shared/api/group-types.ts';
import type { GroupStateMembership } from '../persistence/membership/group-state-membership.ts';
import { denyForBlockedGroupMember, findGroupMember } from './group-policy-primitives.ts';
import { denyGroupPolicy, GROUP_POLICY_ALLOWED, type GroupPolicyActor } from './group-policy-result.ts';

export interface CanReadGroupSnapshotInput {
    readonly snapshot: GroupStateMembership;
    readonly actor: GroupPolicyActor;
    readonly nowEpochMs?: number;
}

export type GroupReadVisibility = 'full' | 'invite' | 'directory' | 'none';

export function canReadGroupSnapshot(
    input: CanReadGroupSnapshotInput
): GroupPolicyResult {
    if (input.snapshot.group.status === 'deleted') {
        return denyGroupPolicy('group-deleted', 'Deleted groups are not readable.');
    }
    const principalId = input.actor.principalId;
    if (!principalId) {
        return denyGroupPolicy(
            'group-policy-denied',
            'A principal is required to read group state.'
        );
    }
    const blockedDenial = denyForBlockedGroupMember(
        findGroupMember(input.snapshot, principalId)
    );
    if (blockedDenial) {
        return blockedDenial;
    }
    const visibility = readGroupVisibility(input);
    return visibility === 'full'
        ? GROUP_POLICY_ALLOWED
        : denyGroupPolicy(
            'group-policy-denied',
            'Only active group members can read full group state.',
            { visibility }
        );
}

export function isGroupDirectoryVisible(input: CanReadGroupSnapshotInput): boolean {
    return readGroupVisibility(input) === 'directory';
}

export function readGroupVisibility(
    input: CanReadGroupSnapshotInput
): GroupReadVisibility {
    const principalId = input.actor.principalId;
    const member = principalId ? findGroupMember(input.snapshot, principalId) : undefined;
    return readGroupMemberVisibility(input.snapshot.group, member, input.nowEpochMs);
}

export function readGroupMemberVisibility(
    group: Group,
    member: GroupMember | undefined,
    nowEpochMs: number | undefined
): GroupReadVisibility {
    if (group.status === 'deleted') {
        return 'none';
    }
    switch (member?.status) {
        case 'active':
            return 'full';
        case 'invited':
            return isInviteExpired(member, nowEpochMs) ? readDirectoryVisibility(group) : 'invite';
        case 'pending':
            return 'invite';
        case 'left':
        case undefined:
            return readDirectoryVisibility(group);
        case 'removed':
        case 'banned':
            return 'none';
    }
}

function readDirectoryVisibility(group: Group): GroupReadVisibility {
    return group.status === 'active' && group.joinMode === 'open' &&
            toGroupDirectoryListing(group.metadata) === 'listed'
        ? 'directory'
        : 'none';
}

function isInviteExpired(member: GroupMember, nowEpochMs: number | undefined): boolean {
    return member.invitationExpiresAtEpochMs !== null &&
        nowEpochMs !== undefined &&
        member.invitationExpiresAtEpochMs <= nowEpochMs;
}
