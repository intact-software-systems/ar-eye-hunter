import {
    GROUP_DIRECTORY_LISTING_METADATA_KEY,
    toGroupDirectoryListing
} from '@shared/api/group-directory/group-directory-listing.ts';
import type { GroupPolicyResult } from '@shared/api/group-policy-types.ts';
import type { AuditStamp, Group, GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';
import type { MutationActor } from '@shared/api/mutation-actor.ts';
import type { GroupStateMembership } from '../persistence/membership/group-state-membership.ts';
import { denyForBlockedGroupMember, findGroupMember } from './group-policy-primitives.ts';
import { denyGroupPolicy, GROUP_POLICY_ALLOWED, type GroupPolicyActor } from './group-policy-result.ts';

export interface CanReadGroupSnapshotInput {
    readonly snapshot: GroupStateMembership;
    readonly actor: GroupPolicyActor;
    readonly nowEpochMs?: number;
}

export type GroupReadVisibility = 'full' | 'invite' | 'directory' | 'none';

/**
 * The only metadata a caller who is not an active member is answered with. A page keeps the answer of its own leave
 * among its rooms, and a room without this setting counts as listed.
 */
const NON_MEMBER_METADATA_KEYS: readonly string[] = [GROUP_DIRECTORY_LISTING_METADATA_KEY];

/** A required audit actor that names nobody. */
const UNATTRIBUTED_ACTOR: MutationActor = { kind: 'service', serviceId: 'rallar-server' };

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

/**
 * The snapshot a mutation answers its caller with. An active member sees the room. Any other caller sees the aggregate
 * facts, `ownerPrincipalId` among them because a group always names its owner, and at most its own row; of the metadata
 * it sees the allowed keys, and an audit stamp it did not write itself keeps its time only.
 */
export function toMembershipScopedGroupSnapshot(snapshot: GroupSnapshot, principalId: string): GroupSnapshot {
    const member = findGroupMember(snapshot, principalId);
    if (member?.status === 'active') {
        return snapshot;
    }
    return {
        ...snapshot,
        group: toNonMemberGroup(snapshot.group, principalId),
        members: member ? [toOwnGroupMember(member)] : [],
        activeSessions: [],
        publicationGrants: []
    };
}

function toNonMemberGroup(group: Group, principalId: string): Group {
    const { guestInvitation: _guestInvitation, ...rest } = group;
    const facts = {
        metadata: Object.fromEntries(
            Object.entries(group.metadata).filter(([key]) => NON_MEMBER_METADATA_KEYS.includes(key))
        ),
        formationElectorate: [],
        created: toOwnAuditStamp(group.created, principalId),
        updated: toOwnAuditStamp(group.updated, principalId)
    };
    switch (rest.status) {
        case 'active':
            return { ...rest, ...facts };
        case 'archived':
            return { ...rest, ...facts, archived: toOwnAuditStamp(rest.archived, principalId) };
        case 'deleted':
            return {
                ...rest,
                ...facts,
                archived: rest.archived && toOwnAuditStamp(rest.archived, principalId),
                deleted: toOwnAuditStamp(rest.deleted, principalId)
            };
    }
}

function toOwnGroupMember(member: Exclude<GroupMember, { status: 'active'; }>): GroupMember {
    const { principalId } = member;
    const facts = { updated: toOwnAuditStamp(member.updated, principalId), invitedByPrincipalId: null };
    switch (member.status) {
        case 'invited':
        case 'pending':
            return { ...member, ...facts };
        case 'left':
            return {
                ...member,
                ...facts,
                joined: member.joined && toOwnAuditStamp(member.joined, principalId),
                left: toOwnAuditStamp(member.left, principalId)
            };
        case 'removed':
            return {
                ...member,
                ...facts,
                joined: member.joined && toOwnAuditStamp(member.joined, principalId),
                removed: toOwnAuditStamp(member.removed, principalId)
            };
        case 'banned':
            return {
                ...member,
                ...facts,
                joined: member.joined && toOwnAuditStamp(member.joined, principalId),
                banned: toOwnAuditStamp(member.banned, principalId)
            };
    }
}

function toOwnAuditStamp(stamp: AuditStamp, principalId: string): AuditStamp {
    return stamp.actor.kind !== 'service' && stamp.actor.principalId === principalId
        ? stamp
        : { atEpochMs: stamp.atEpochMs, actor: UNATTRIBUTED_ACTOR, reason: null, traceId: null, requestId: null };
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
