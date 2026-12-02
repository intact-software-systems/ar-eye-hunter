import { allocateLobbyPlaces } from '@shared/api/room-lobbies/room-lobby-allocation.ts';
import {
    readGroupSessionSchedule,
    toGroupSessionTiming
} from '@shared/api/group-sessions/group-session-schedule.ts';
import { isGroupSpectator } from '@shared/api/group-spectating.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';

import { toPolicySnapshot } from '../mutation/aggregate/group-aggregate-mutation-policy.ts';
import type {
    GroupMutationCommand,
    GroupMutationComputed,
    GroupMutationFacts,
    GroupMutationRead
} from '../mutation/group-mutation-contracts.ts';
import {
    noOp,
    rejected,
    rejectedByGroupPolicy,
    requireGroup
} from '../mutation/group-mutation-result.ts';
import { canMutateActiveGroup } from '../policy/group-lifecycle-policy.ts';
import { canUseGroupAdmissionCredentials } from '../policy/group-membership-admission-policy.ts';
import { withPendingTransfers } from './group-session-reservation-storage.ts';
import { computeReservationTransfer } from './compute-reservation-transfer.ts';
import { computeSessionInterestEffect, computeSessionWrite, type GroupSessionMutation } from './group-session-write.ts';
import { computeGroupSessionReservation } from './group-session-reservations.ts';

/** Schedule edits and account intent share the same group CAS as admission and retirement. */
export function computeGroupSessionMutation(
    command: Extract<GroupMutationCommand, { operation: 'changeGroupSession'; }>,
    read: GroupMutationRead,
    facts: GroupMutationFacts
): GroupMutationComputed {
    const stored = requireGroup(read, command.aggregateRef);
    const active = canMutateActiveGroup({ group: stored.value, nowEpochMs: facts.attemptAtEpochMs });
    if (!active.allowed) {
        return rejectedByGroupPolicy({ command, read, facts, denial: active });
    }
    const schedule = readGroupSessionSchedule(stored.value.metadata);
    const refuse = (message: string) => rejected({ command, read, facts, rejectionCode: 'group-mutation-rejected', message });
    if (schedule === null) return refuse('This room is not scheduled.');
    if (facts.internalAuthority === 'guest-booking' && !schedule.guestBooking) return refuse('Guest booking is disabled for this session.');
    if (command.input.actorPrincipalId === null) return refuse('An authenticated account is required.');
    if (command.input.expectedScheduleRevision !== schedule.revision) return refuse('The schedule has changed. Review it again.');
    if (!read.sessionReservations || !read.activeMembers) {
        throw new TypeError('Session changes require complete schedule, actor, reservation and member reads');
    }
    const mutation: GroupSessionMutation = {
        command,
        read,
        facts,
        stored,
        schedule,
        principalId: command.input.actorPrincipalId,
        reservations: read.sessionReservations,
        activeMembers: read.activeMembers
    };
    if (command.input.action === 'issue-transfer' || command.input.action === 'redeem-transfer' || command.input.action === 'cancel-transfer') {
        return computeReservationTransfer(mutation, command.input);
    }
    return command.input.action === 'reschedule' || command.input.action === 'cancel'
        ? computeOrganizerScheduleChange(mutation)
        : computeAccountReservationChange(mutation);
}

function computeOrganizerScheduleChange(mutation: GroupSessionMutation): GroupMutationComputed {
    const { command, read, facts, stored, schedule, principalId } = mutation;
    const timing = toGroupSessionTiming(schedule, facts.attemptAtEpochMs);
    const action = command.input.action;
    const rejection = stored.value.ownerPrincipalId !== principalId || read.actorMember?.status !== 'active'
        ? 'Only the current organizer may change the schedule.'
        : timing.phase !== 'upcoming'
        ? 'The schedule cannot change after the lobby opens.'
        : action === 'reschedule' &&
                (command.input.startsAtEpochMs === null ||
                    command.input.startsAtEpochMs <= facts.attemptAtEpochMs + 600_000)
        ? 'The rescheduled lobby must open in the future.'
        : null;
    if (rejection !== null) {
        return rejected({ command, read, facts, rejectionCode: 'group-mutation-rejected', message: rejection });
    }
    const nextSchedule = {
        ...schedule,
        revision: schedule.revision + 1,
        startsAtEpochMs: command.input.startsAtEpochMs ?? schedule.startsAtEpochMs,
        cancelledAtEpochMs: action === 'cancel' ? facts.attemptAtEpochMs : null
    };
    return computeSessionWrite(mutation, {
        schedule: nextSchedule,
        reservations: { ...command.aggregateRef, scheduleRevision: nextSchedule.revision, principalIds: [] },
        intentEffects: [],
        editsSchedule: true
    });
}

function computeAccountReservationChange(mutation: GroupSessionMutation): GroupMutationComputed {
    const { command, read, facts, stored, schedule, reservations, principalId } = mutation;
    const action = command.input.action;
    if (action !== 'reserve' && action !== 'withdraw') {
        throw new TypeError('Account reservation change requires reserve or withdraw');
    }
    const lobby = read.lobbyState?.lobby?.value;
    // Deadline delivery can lag the reservation request. Resolve current seats and queued offers at the same instant.
    const places = lobby && action === 'reserve' ? allocateLobbyPlaces(lobby, facts.attemptAtEpochMs, lobby.revision + 1) : lobby;
    const activePlayerPrincipalIds = places?.seats.map(seat => seat.principalId)
        ?? mutation.activeMembers.filter(member => !isGroupSpectator(member)).map(member => member.principalId);
    if (action === 'reserve') {
        const registered = reservations.value.principalIds.includes(principalId) || activePlayerPrincipalIds.includes(principalId);
        if (places?.registration.closed && !registered) {
            return rejectedByGroupPolicy({
                command, read, facts,
                denial: { allowed: false, code: 'group-admission-closed', message: 'Lobby registration has closed.' }
            });
        }
        const credentials = canUseGroupAdmissionCredentials({
            snapshot: toPolicySnapshot(read, command.aggregateRef, facts.attemptAtEpochMs),
            actor: { principalId, sessionId: command.input.actorSessionId ?? undefined },
            guestBooking: facts.internalAuthority === 'guest-booking',
            nowEpochMs: facts.attemptAtEpochMs
        });
        if (!credentials.allowed) {
            return rejectedByGroupPolicy({ command, read, facts, denial: credentials });
        }
    }
    if (stored.value.maxMembers === null) {
        throw new TypeError('Scheduled rooms require explicit capacity');
    }
    const result = computeGroupSessionReservation({
        schedule,
        reservations: reservations.value,
        activePlayerPrincipalIds,
        nowEpochMs: facts.attemptAtEpochMs,
        action,
        principalId,
        expectedScheduleRevision: command.input.expectedScheduleRevision,
        maxPlayers: stored.value.maxMembers
    });
    if (result.outcome === 'denied') {
        return rejected({
            command,
            read,
            facts,
            rejectionCode: 'group-mutation-rejected',
            message: `Reservation refused: ${result.reason}.`
        });
    }
    const pendingTransfers = (reservations.value.pendingTransfers ?? []).filter(offer => result.reservations.principalIds.includes(offer.principalId));
    const nextReservations = withPendingTransfers({ ...command.aggregateRef, ...result.reservations }, pendingTransfers);
    const intentEffect = computeSessionInterestEffect(mutation);
    return intentEffect === null && jsonEquals(nextReservations, reservations.value)
        ? noOp(command, read, facts)
        : computeSessionWrite(mutation, {
            schedule,
            reservations: nextReservations,
            intentEffects: intentEffect ? [intentEffect] : [],
            editsSchedule: false
        });
}
