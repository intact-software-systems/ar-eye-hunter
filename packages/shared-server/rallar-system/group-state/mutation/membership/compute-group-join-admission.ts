import { readGroupSessionSchedule, toGroupSessionTiming } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { GroupMember } from '@shared/api/group-types.ts';

import { readJoinCode } from '../../policy/group-join-code.ts';
import { canJoinGroup, groupJoinRole } from '../../policy/group-membership-admission-policy.ts';
import { liveStandbyAdmission } from '../../schedule/reservations/live-standby-allocation.ts';
import { occupiedSessionPlayers } from '../../schedule/reservations/settle-scheduled-seats.ts';
import {
    assertAllowed,
    assertPrincipalAuthority,
    toPolicySnapshot
} from '../aggregate/group-aggregate-mutation-policy.ts';
import {
    GroupMutationRejectedError,
    type GroupMutationCommand,
    type GroupMutationComputed,
    type GroupMutationFacts,
    type GroupMutationRead
} from '../group-mutation-contracts.ts';
import { auditStamp, noOp, requireGroup } from '../group-mutation-result.ts';
import { computeGroupMembershipWrite } from '../write/compute-group-membership-write.ts';
import { resolveAdmittedMemberStatus } from './compute-group-admission-mutation.ts';
import { computeMembershipSubscriptionEffects } from './compute-group-membership-mutation.ts';
import { isGuestAdmissionRequest } from './group-guest-admission.ts';
import { createJoinedGroupMember, groupMemberEventType } from './transition-group-member-lifecycle.ts';

interface JoinInput {
    readonly command: Extract<GroupMutationCommand, { operation: 'joinGroup' | 'acceptGroupInvite'; }>;
    readonly read: GroupMutationRead;
    readonly facts: GroupMutationFacts;
    readonly verifiedEventInvitation?: true;
}

export function computeGroupJoinAdmission(input: JoinInput): GroupMutationComputed {
    const { command, read, facts } = input;
    const { existing, guestAdmission } = resolveGroupJoinAdmission(input);
    if (guestAdmission && existing) {
        if (
            !existing.guestLease || existing.status !== 'active' ||
            existing.guestLease.expiresAtEpochMs <= facts.attemptAtEpochMs
        ) {
            throw new GroupMutationRejectedError(
                'This guest identity is unavailable. Use a fresh invitation and guest identity.'
            );
        }
        return noOp(command, read, facts);
    }
    const role = resolveJoinParticipation(command, read, facts.attemptAtEpochMs);
    if (!role) {
        return noOp(command, read, facts);
    }
    const status = role === 'spectator'
        ? 'active'
        : resolveAdmittedMemberStatus({
            read,
            facts,
            existing,
            verifiedInvitation: guestAdmission || input.verifiedEventInvitation
        });
    if (existing?.status === 'active' && status === 'pending') {
        throw new GroupMutationRejectedError('Player promotion requires admission approval.');
    }
    if (existing?.status === 'pending' && status === 'pending') {
        return noOp(command, read, facts);
    }
    const audit = auditStamp(command, facts, command.targetPrincipalId);
    const member = createJoinedGroupMember({ command, existing, role, status, audit, facts });
    return computeGroupMembershipWrite({
        command,
        read,
        facts,
        members: [member],
        eventType: existing?.status === 'active' ? 'member-role-changed' : groupMemberEventType(status),
        publicationGrantEffects: [],
        subscriptionEffects: computeMembershipSubscriptionEffects(command.aggregateRef, read, member)
    });
}

interface GroupJoinAdmission {
    readonly guestAdmission: boolean;
    readonly existing: GroupMember | undefined;
}

function resolveGroupJoinAdmission({ command, read, facts, verifiedEventInvitation }: JoinInput): GroupJoinAdmission {
    const guestAdmission = facts.internalAuthority === 'guest-redemption';
    if (!guestAdmission) {
        assertPrincipalAuthority(command, command.targetPrincipalId);
    }
    const snapshot = toPolicySnapshot(read, command.aggregateRef, facts.attemptAtEpochMs);
    const existing = read.targetMember ?? undefined;
    if (command.input.guestBookingRevision !== undefined) {
        assertGuestReservation(command, read, facts.attemptAtEpochMs);
    }
    const joinCodeMetadata = readJoinCode(snapshot.group.metadata);
    assertAllowed(
        canJoinGroup({
            snapshot,
            actor: {
                principalId: command.targetPrincipalId,
                sessionId: command.input.actorSessionId ?? undefined
            },
            guestBooking: guestAdmission && command.input.guestBookingRevision !== undefined,
            verifiedEventInvitation,
            guestInvitationVerifier: guestAdmission ? command.input.inviteToken ?? undefined : undefined,
            nowEpochMs: facts.attemptAtEpochMs,
            capacity: facts.capacity,
            sessionReservations: read.sessionReservations?.value,
            participation: guestAdmission && existing ? undefined : command.input.participation ?? undefined,
            joinCode: command.input.joinCode ?? undefined,
            joinCodeVerifier: facts.joinCodeVerifier ?? undefined,
            expectedJoinCodeVerifier: snapshot.group.joinMode === 'code'
                ? (joinCodeMetadata?.verifier ?? '')
                : undefined,
            joinCodeExpiresAtEpochMs: joinCodeMetadata?.expiresAtEpochMs
        })
    );
    // A verified invitation supersedes the transient request. Keep its stored row in the write guard.
    return {
        guestAdmission,
        existing: guestAdmission && existing && isGuestAdmissionRequest(snapshot.group, existing) ? undefined : existing
    };
}

function assertGuestReservation(
    command: Extract<GroupMutationCommand, { operation: 'joinGroup' | 'acceptGroupInvite'; }>,
    read: GroupMutationRead,
    nowEpochMs: number
): void {
    const group = requireGroup(read, command.aggregateRef).value;
    const schedule = readGroupSessionSchedule(group.metadata);
    const standby = schedule && read.sessionReservations && group.maxMembers !== null
        ? liveStandbyAdmission({
            schedule,
            reservations: read.sessionReservations.value,
            maxPlayers: group.maxMembers,
            nowEpochMs,
            activePlayerPrincipalIds: occupiedSessionPlayers(read, nowEpochMs),
            lobbyPolicy: read.lobbyState?.lobby?.value.policy
        }, command.targetPrincipalId)
        : null;
    const phase = schedule && toGroupSessionTiming(schedule, nowEpochMs).phase;
    const reserved = (phase === 'lobby' || phase === 'start-ready') &&
        read.sessionReservations?.value.principalIds.includes(command.targetPrincipalId);
    if (
        !schedule?.guestBooking || schedule.revision !== command.input.guestBookingRevision ||
        !(standby?.canEnter ?? reserved)
    ) {
        throw new GroupMutationRejectedError('Claim requires an open lobby and a current guest reservation.');
    }
}

function resolveJoinParticipation(
    command: Extract<GroupMutationCommand, { operation: 'joinGroup' | 'acceptGroupInvite'; }>,
    read: GroupMutationRead,
    nowEpochMs: number
): GroupMember['role'] | null {
    const existing = read.targetMember;
    const role = groupJoinRole(existing, command.input.participation);
    const lobby = read.lobbyState?.lobby?.value;
    const existingSeat = lobby?.seats.find((seat) => seat.principalId === command.targetPrincipalId);
    const deadline = existingSeat?.admissionWindow ?? existingSeat?.returnWindow ?? existingSeat?.offerWindow;
    const requiresSeat = role !== 'spectator' && lobby &&
        (!existingSeat || (deadline && deadline.dueAtEpochMs <= nowEpochMs));
    return existing?.status === 'active' && existing.role === role && !requiresSeat ? null : role;
}
