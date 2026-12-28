import type { AuditStamp, GroupEventType, GroupMember, GroupMemberStatus } from '@shared/api/group-types.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';

import type { GroupMutationCommand, GroupMutationFacts } from '../group-mutation-contracts.ts';
import { auditStamp } from '../group-mutation-result.ts';

type GroupMemberLifecycleInput =
    & Omit<GroupMember, 'status' | 'left' | 'removed' | 'banned'>
    & Readonly<{
        left: AuditStamp | null;
        removed: AuditStamp | null;
        banned: AuditStamp | null;
    }>;

interface CreateJoinedGroupMemberInput {
    readonly command: Extract<GroupMutationCommand, { operation: 'joinGroup' | 'acceptGroupInvite'; }>;
    readonly existing: GroupMember | undefined;
    readonly role: GroupMember['role'];
    readonly status: 'active' | 'pending';
    readonly audit: AuditStamp;
    readonly facts: GroupMutationFacts;
}

export function createJoinedGroupMember(
    { command, existing, role, status, audit, facts }: CreateJoinedGroupMemberInput
): GroupMember {
    const guestLease = status === 'active' && facts.internalAuthority === 'guest-redemption'
        ? {
            ...(command.input.guestBookingRevision !== undefined && command.input.guestTransport &&
                { bookingSessionId: command.input.guestTransport.sessionId }),
            ...(command.input.guestDisplayName && { displayName: command.input.guestDisplayName }),
            admittedAtEpochMs: facts.attemptAtEpochMs,
            expiresAtEpochMs: facts.attemptAtEpochMs + ROOM_GUEST_LIFETIME_MS
        }
        : existing?.guestLease;
    const matchSide = existing?.matchSide ?? facts.matchSide;
    return {
        ...command.aggregateRef,
        principalId: command.targetPrincipalId,
        ...(guestLease && { guestLease }),
        ...(matchSide && { matchSide }),
        role,
        updated: audit,
        left: null,
        removed: null,
        banned: null,
        invitedByPrincipalId: existing?.invitedByPrincipalId ?? null,
        invitationExpiresAtEpochMs: existing?.invitationExpiresAtEpochMs ?? null,
        ...(status === 'active'
            ? { status, joined: existing?.joined ?? audit }
            : { status, joined: null })
    };
}

interface CreateUpsertGroupMemberInput {
    readonly command: Extract<GroupMutationCommand, { operation: 'upsertMember'; }>;
    readonly facts: GroupMutationFacts;
    readonly existing: GroupMember | undefined;
    /** The admission-resolved landing status, not necessarily the input's. */
    readonly status: GroupMemberStatus;
    readonly role: GroupMember['role'];
    readonly invitedByPrincipalId: string | null;
    readonly invitationExpiresAtEpochMs: number | null;
}

export function createUpsertGroupMember({
    command,
    facts,
    existing,
    status,
    role,
    invitedByPrincipalId,
    invitationExpiresAtEpochMs
}: CreateUpsertGroupMemberInput): GroupMember {
    const audit = auditStamp(
        command,
        facts,
        command.input.actorPrincipalId ?? command.targetPrincipalId
    );
    return transitionGroupMemberLifecycle(
        {
            ...command.aggregateRef,
            principalId: command.targetPrincipalId,
            ...(existing?.guestLease && { guestLease: existing.guestLease }),
            ...(existing?.matchSide && { matchSide: existing.matchSide }),
            role,
            joined: existing?.joined ?? audit,
            updated: audit,
            left: existing?.left ?? null,
            removed: existing?.removed ?? null,
            banned: existing?.banned ?? null,
            invitedByPrincipalId,
            invitationExpiresAtEpochMs
        },
        status,
        audit
    );
}

export function transitionGroupMemberLifecycle(
    member: GroupMemberLifecycleInput,
    status: GroupMemberStatus,
    audit: AuditStamp
): GroupMember {
    if (status === 'invited' || status === 'pending') {
        return {
            ...member,
            status,
            joined: null,
            left: null,
            removed: null,
            banned: null
        };
    }
    if (status === 'active') {
        return {
            ...member,
            status,
            joined: member.joined ?? audit,
            left: null,
            removed: null,
            banned: null
        };
    }
    if (status === 'left') {
        return { ...member, status, left: audit, removed: null, banned: null };
    }
    if (status === 'removed') {
        return { ...member, status, left: null, removed: audit, banned: null };
    }
    return { ...member, status, left: null, removed: null, banned: audit };
}

export function groupMemberEventType(status: GroupMemberStatus): GroupEventType {
    switch (status) {
        case 'invited':
            return 'member-invited';
        case 'pending':
            return 'member-admission-requested';
        case 'active':
            return 'member-joined';
        case 'left':
            return 'member-left';
        case 'removed':
            return 'member-removed';
        case 'banned':
            return 'member-banned';
    }
}
