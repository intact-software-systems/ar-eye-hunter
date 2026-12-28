import type { AuditStamp, Group, GroupMember } from '@shared/api/group-types.ts';
import { roomGuestAccessMode } from '@shared/api/room-guests/access.ts';

import { isLiveGroupPresenceSession } from '../../policy/group-policy-primitives.ts';
import { GroupMutationRejectedError, type GroupMutationRead } from '../group-mutation-contracts.ts';
import type { ComputeGroupMembershipWriteInput } from '../write/compute-group-membership-write.ts';
import { isGuestAdmissionRequest } from './group-guest-admission.ts';

interface GuestManagerTransfer {
    readonly actor: GroupMember;
    readonly target: GroupMember;
    readonly group: Group;
    readonly read: GroupMutationRead;
    readonly nowEpochMs: number;
    readonly audit: AuditStamp;
}

export function computeGuestManagerTransfer(
    { actor, target, group, read, nowEpochMs, audit }: GuestManagerTransfer
): readonly GroupMember[] {
    if (
        !actor.guestLease?.temporaryManager || !target.guestLease || target.role !== 'member' ||
        roomGuestAccessMode(group, target, nowEpochMs) !== 'room' ||
        !read.authorityPresenceSessions.some((session) =>
            session.principalId === target.principalId &&
            isLiveGroupPresenceSession(session, nowEpochMs)
        )
    ) {
        throw new GroupMutationRejectedError('Transfer requires a present guest player.');
    }
    const { temporaryManager: _previousManager, ...previousLease } = actor.guestLease;
    return [
        { ...actor, role: 'member', guestLease: previousLease, updated: audit },
        { ...target, role: 'owner', guestLease: { ...target.guestLease, temporaryManager: true }, updated: audit }
    ];
}

interface GuestMembershipChange {
    readonly previous: GroupMember;
    readonly member: GroupMember;
    readonly group: Group;
    readonly input: ComputeGroupMembershipWriteInput;
}

/** Moderation revokes the reusable room invitation. Voluntary departure and expiry leave it alone. */
export function applyGuestMembershipChange({ previous, member, group, input }: GuestMembershipChange): Group {
    const { command, eventMembership, facts } = input;
    if (
        isGuestAdmissionRequest(group, previous) &&
        (member.role !== 'member' || member.status === 'invited' ||
            member.status === 'active' && (!member.guestLease || facts.internalAuthority !== 'guest-redemption'))
    ) {
        throw new GroupMutationRejectedError('A pending guest requires a verified guest admission.');
    }
    if (!previous.guestLease) {
        return group;
    }
    const appointedManager = command.operation === 'transferGroupOwnership' && group.temporaryPlayerRoom &&
        member.role === 'owner' && member.guestLease?.temporaryManager && member.principalId === group.ownerPrincipalId;
    const eventOwner = eventMembership !== undefined && group.eventRoom?.guestHosted === true &&
        member.principalId === group.ownerPrincipalId && member.role === 'owner' && member.status === 'active';
    if (!appointedManager && !eventOwner && (member.role === 'admin' || member.role === 'owner')) {
        throw new GroupMutationRejectedError('Guest members cannot govern the room.');
    }
    if (
        (!eventMembership && member.status === 'active' && previous.status !== 'active') ||
        (!member.guestLease && !eventOwner)
    ) {
        throw new GroupMutationRejectedError('A guest identity may be admitted only by redeeming an invitation.');
    }
    if (eventMembership || previous.status === member.status || facts.internalAuthority === 'guest-expiry') {
        return group;
    }
    if (
        command.input.actorPrincipalId === member.principalId && previous.status === 'active' &&
        member.status === 'left'
    ) {
        return group;
    }
    if (command.input.actorPrincipalId !== input.read.group?.value.ownerPrincipalId) {
        throw new GroupMutationRejectedError('Only the room owner may change a guest membership.');
    }
    if (previous.status === 'active' || member.status === 'removed' || member.status === 'banned') {
        const { guestInvitation: _invalidInvitation, ...revoked } = group;
        return revoked;
    }
    return group;
}
