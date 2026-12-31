import type { GroupLifecyclePolicy } from '@shared/api/group-lifecycle/group-lifecycle-policy.ts';
import type { GroupPolicyResult } from '@shared/api/group-policy-types.ts';
import { readGroupSessionSchedule, toGroupSessionTiming } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { SessionOfferWindows } from '@shared/api/group-sessions/session-offer-windows.ts';
import type { GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';
import { type RoomLobby } from '@shared/api/room-lobbies/room-lobby.ts';
import type { GroupSessionReservations } from '../schedule/reservations/group-session-reservations.ts';
import { canUseGroupAdmissionCredentials } from './can-use-group-admission-credentials.ts';
import { denyGroupParticipationCapacity } from './deny-group-participation-capacity.ts';
import { denyUnlessGroupLifecycleManager } from './group-lifecycle-manager-policy.ts';
import {
    denyForBlockedGroupMember,
    denyUnlessActiveGroupMember,
    findActorGroupMember,
    findGroupMember,
    isLiveGroupPresenceSession,
    requireActiveGroup
} from './group-policy-primitives.ts';
import { denyGroupPolicy, GROUP_POLICY_ALLOWED, type GroupPolicyActor } from './group-policy-result.ts';

export interface GroupPolicyCapacityConfig {
    readonly defaultMaxMembers: number | null;
    readonly scheduledSeatAlertsEnabled?: boolean;
    readonly sessionOfferWindowsByApplication?: Readonly<Record<string, SessionOfferWindows>>;
    readonly lobbyPoliciesByApplication?: Readonly<Record<string, RoomLobby.Policy>>;
}

export interface CanJoinGroupInput {
    readonly snapshot: GroupSnapshot;
    readonly actor: GroupPolicyActor;
    readonly nowEpochMs?: number;
    readonly capacity?: GroupPolicyCapacityConfig;
    readonly sessionReservations?: GroupSessionReservations;
    readonly participation?: 'player' | 'spectator';
    readonly joinCode?: string;
    readonly joinCodeVerifier?: string;
    readonly expectedJoinCodeVerifier?: string;
    readonly guestInvitationVerifier?: string;
    readonly verifiedEventInvitation?: true;
    readonly guestBooking?: boolean;
    readonly joinCodeExpiresAtEpochMs?: number;
}

export interface CanConnectGroupPresenceSessionInput {
    readonly snapshot: GroupSnapshot;
    readonly actor: GroupPolicyActor;
    readonly sessionId: string;
    readonly nowEpochMs?: number;
}

export interface CanActivateGroupMemberInput {
    readonly role?: GroupMember['role'];
    readonly snapshot: GroupSnapshot;
    readonly targetPrincipalId: string;
    readonly nowEpochMs?: number;
    readonly capacity?: GroupPolicyCapacityConfig;
    readonly sessionReservations?: GroupSessionReservations;
}

export interface CanDecideGroupAdmissionInput {
    readonly snapshot: GroupSnapshot;
    readonly actor: GroupPolicyActor;
    readonly policy: GroupLifecyclePolicy;
    readonly activeMemberPrincipalIds: readonly string[];
    readonly nowEpochMs?: number;
}

export function groupJoinRole(
    member: GroupMember | null | undefined,
    participation: CanJoinGroupInput['participation'] | null
): GroupMember['role'] {
    if (participation === 'spectator') {
        return 'spectator';
    }
    if (participation === 'player' && member?.role === 'spectator') {
        return 'member';
    }
    return member?.status === 'active' ? member.role : 'member';
}

export function canJoinGroup(input: CanJoinGroupInput): GroupPolicyResult {
    const lifecycleDenial = requireActiveGroup(input.snapshot.group, input.nowEpochMs) ??
        denyClosedScheduledLobby(input.snapshot, input.nowEpochMs);
    if (lifecycleDenial) {
        return lifecycleDenial;
    }
    const principalId = input.actor.principalId;
    if (!principalId) {
        return denyGroupPolicy('group-policy-denied', 'A principal is required to join a group.');
    }
    const member = findGroupMember(input.snapshot, principalId);
    const memberDenial = denyForBlockedGroupMember(member);
    if (memberDenial) {
        return memberDenial;
    }
    const role = groupJoinRole(member, input.participation);
    if (input.verifiedEventInvitation) {
        const group = input.snapshot.group;
        if (
            group.eventRoom?.lobbyGroupId !== group.groupId || group.eventRoom.guestHosted ||
            input.participation !== 'player'
        ) {
            return denyGroupPolicy('group-policy-denied', 'This event invitation cannot be used here.');
        }
    }
    const capacityDenial = denyGroupParticipationCapacity({
        snapshot: input.snapshot,
        member,
        role,
        capacity: input.capacity,
        targetPrincipalId: principalId,
        sessionReservations: input.sessionReservations,
        nowEpochMs: input.nowEpochMs
    });
    if (capacityDenial) {
        return capacityDenial;
    }
    if (input.guestInvitationVerifier !== undefined) {
        const invitation = input.snapshot.group.guestInvitation;
        return input.snapshot.group.kind === 'room' && invitation && input.nowEpochMs !== undefined &&
                invitation.expiresAtEpochMs > input.nowEpochMs && invitation.verifier === input.guestInvitationVerifier
            ? GROUP_POLICY_ALLOWED
            : denyGroupPolicy('group-policy-denied', 'The room guest invitation is unavailable.');
    }
    return input.verifiedEventInvitation ? GROUP_POLICY_ALLOWED : canUseGroupAdmissionCredentials(input);
}

export function canConnectGroupPresenceSession(
    input: CanConnectGroupPresenceSessionInput
): GroupPolicyResult {
    const lifecycleDenial = requireActiveGroup(input.snapshot.group, input.nowEpochMs) ??
        denyClosedScheduledLobby(input.snapshot, input.nowEpochMs);
    if (lifecycleDenial) {
        return lifecycleDenial;
    }
    const principalId = input.actor.principalId;
    if (!principalId) {
        return denyGroupPolicy(
            'member-not-active',
            'An active group member is required for presence.'
        );
    }
    const memberDenial = denyUnlessActiveGroupMember(
        findGroupMember(input.snapshot, principalId)
    );
    if (memberDenial) {
        return memberDenial;
    }
    const cap = input.snapshot.group.maxSessionsPerMember;
    if (cap !== null) {
        const liveSessions = input.snapshot.activeSessions.filter(
            (session) =>
                session.principalId === principalId &&
                isLiveGroupPresenceSession(session, input.nowEpochMs)
        );
        const alreadyConnected = liveSessions.some(
            (session) => session.sessionId === input.sessionId
        );
        if (!alreadyConnected && liveSessions.length >= cap) {
            return denyGroupPolicy(
                'member-session-limit-reached',
                'Group member session capacity has been reached.'
            );
        }
    }
    return GROUP_POLICY_ALLOWED;
}

export function canChangeOwnGroupMembership(
    storedMember: GroupMember | undefined,
    requestedStatus: GroupMember['status']
): GroupPolicyResult {
    const blocked = denyForBlockedGroupMember(storedMember);
    if (blocked) {
        return blocked;
    }
    return !storedMember && requestedStatus === 'left'
        ? denyGroupPolicy('member-not-active', 'A group membership is required to leave the group.')
        : GROUP_POLICY_ALLOWED;
}

export function canActivateGroupMember(
    input: CanActivateGroupMemberInput
): GroupPolicyResult {
    const lifecycleDenial = requireActiveGroup(input.snapshot.group, input.nowEpochMs) ??
        denyClosedScheduledLobby(input.snapshot, input.nowEpochMs);
    if (lifecycleDenial) {
        return lifecycleDenial;
    }
    const member = findGroupMember(input.snapshot, input.targetPrincipalId);
    return denyGroupParticipationCapacity({
        snapshot: input.snapshot,
        member,
        role: input.role ?? member?.role ?? 'member',
        capacity: input.capacity,
        targetPrincipalId: input.targetPrincipalId,
        sessionReservations: input.sessionReservations,
        nowEpochMs: input.nowEpochMs
    }) ??
        GROUP_POLICY_ALLOWED;
}

export function canDecideGroupAdmission(
    input: CanDecideGroupAdmissionInput
): GroupPolicyResult {
    const lifecycleDenial = requireActiveGroup(input.snapshot.group, input.nowEpochMs);
    if (lifecycleDenial) {
        return lifecycleDenial;
    }
    const blocked = denyUnlessActiveGroupMember(
        findActorGroupMember(input.snapshot, input.actor)
    );
    if (blocked) {
        return blocked;
    }
    return denyUnlessGroupLifecycleManager(
        input,
        'Only a group manager can decide admissions.'
    ) ?? GROUP_POLICY_ALLOWED;
}

function denyClosedScheduledLobby(
    snapshot: GroupSnapshot,
    nowEpochMs: number | undefined
): GroupPolicyResult | undefined {
    const schedule = readGroupSessionSchedule(snapshot.group.metadata);
    if (schedule === null) {
        return undefined;
    }
    if (nowEpochMs === undefined) {
        throw new TypeError('Scheduled admission requires the current attempt clock');
    }
    const timing = toGroupSessionTiming(schedule, nowEpochMs);
    return timing.phase === 'upcoming' || timing.phase === 'cancelled'
        ? denyGroupPolicy(
            'group-admission-closed',
            timing.phase === 'cancelled'
                ? 'This scheduled session was cancelled.'
                : 'This scheduled lobby has not opened yet.'
        )
        : undefined;
}
