import { allocateScheduledSeats, rescheduleReservations, transferableSessionPrincipals } from './group-session-waitlist.ts';
import { addDeviceConsent, decodeEventPushSubscription } from '@shared/api/room-events/room-event-alerts.ts';
import { assertSupportedPushDevice } from '../../room-events/event-web-push.ts';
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
    facts: GroupMutationFacts,
    seriesId?: string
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
    if (command.input.action === 'settle-waitlist') {
        if (facts.internalAuthority !== 'session-seat-deadline') return refuse('Scheduled seat settlement requires its deadline worker.');
        const due = command.input.dueAtEpochMs;
        if (stored.value.created.atEpochMs !== command.input.groupCreatedAtEpochMs || command.input.expectedScheduleRevision !== schedule.revision ||
            !read.sessionReservations?.value.waitlist?.some(row => 'expiresAtEpochMs' in row && row.expiresAtEpochMs === due)) return noOp(command, read, facts);
        if (facts.attemptAtEpochMs < command.input.dueAtEpochMs) throw new TypeError('Scheduled seat settlement arrived before its deadline.');
        if (!read.activeMembers || stored.value.maxMembers === null) throw new TypeError('Scheduled settlement requires the active player roster.');
        const seats = allocateScheduledSeats({ schedule, reservations: read.sessionReservations.value, allocationRevision: stored.value.snapshotVersion + 1,
            nowEpochMs: facts.attemptAtEpochMs, cutoffEpochMs: read.lobbyState?.lobby?.value.registration.atEpochMs ?? undefined, maxPlayers: stored.value.maxMembers, activePlayerPrincipalIds: occupiedSessionPlayers(read, facts.attemptAtEpochMs) });
        const transfers = (read.sessionReservations.value.pendingTransfers ?? []).filter(offer => transferableSessionPrincipals(seats, facts.attemptAtEpochMs).includes(offer.principalId));
        return computeSessionWrite({command, read, facts, stored, reservations: read.sessionReservations}, {
            schedule, reservations: withPendingTransfers({ ...command.aggregateRef, ...seats }, transfers), editsSchedule: false, intentEffects: []
        });
    }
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
    if (command.input.action === 'enable-seat-alerts' || command.input.action === 'disable-seat-alerts') {
        const storedSeats = mutation.reservations.value;
        const { alerts: previous = [], ...seats } = storedSeats;
        let alerts;
        if (command.input.action === 'enable-seat-alerts') {
            if (!transferableSessionPrincipals(storedSeats, facts.attemptAtEpochMs).includes(mutation.principalId)) return refuse('A scheduled place is required.');
            const device = decodeEventPushSubscription(command.input.subscription);
            assertSupportedPushDevice(device);
            alerts = addDeviceConsent(previous, mutation.principalId, device, mutation.reservations.entry.revision + 1);
        } else alerts = previous.filter(device => device.principalId !== mutation.principalId);
        return jsonEquals(previous, alerts) ? noOp(command, read, facts) : computeSessionWrite(mutation, {
            schedule, reservations: alerts.length ? { ...seats, alerts } : seats, editsSchedule: false, intentEffects: []
        });
    }
    if (command.input.action === 'issue-transfer' || command.input.action === 'redeem-transfer' || command.input.action === 'cancel-transfer') {
        return computeReservationTransfer(mutation, command.input);
    }
    if ((command.input.action === 'reschedule' || command.input.action === 'cancel') && schedule.seriesId !== seriesId) {
        return refuse('Edit a series date through its series preview.');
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
        : timing.phase !== 'upcoming' && !(schedule.seriesId && timing.phase === 'cancelled' && facts.attemptAtEpochMs < timing.lobbyOpensAtEpochMs)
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
        reservations: { ...command.aggregateRef, ...(action === 'cancel' ? {scheduleRevision: nextSchedule.revision, principalIds: []} :
            rescheduleReservations(mutation.reservations.value, nextSchedule, facts.attemptAtEpochMs, facts.sessionOfferWindows, read.lobbyState?.lobby?.value.registration.atEpochMs ?? undefined)) },
        intentEffects: [],
        editsSchedule: true
    });
}

function computeAccountReservationChange(mutation: GroupSessionMutation): GroupMutationComputed {
    const { command, read, facts, stored, schedule, reservations, principalId } = mutation;
    const action = command.input.action;
    if (action !== 'reserve' && action !== 'withdraw' && action !== 'wait' && action !== 'reconfirm' && action !== 'accept-offer') {
        throw new TypeError('Unsupported session reservation decision');
    }
    const lobby = read.lobbyState?.lobby?.value;
    // Deadline delivery can lag the reservation request. Resolve current seats and queued offers at the same instant.
    const places = lobby ? allocateLobbyPlaces(lobby, facts.attemptAtEpochMs, lobby.revision + 1) : lobby;
    const activePlayerPrincipalIds = occupiedSessionPlayers(read, facts.attemptAtEpochMs);
    if (action !== 'withdraw') {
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
        allocationRevision: stored.value.snapshotVersion + 1,
        cutoffEpochMs: places?.registration.atEpochMs ?? undefined,
        eligibleUntilEpochMs: facts.internalAuthority !== 'guest-booking' && stored.value.joinMode === 'invite-only' && read.actorMember?.status === 'invited'
            ? read.actorMember.invitationExpiresAtEpochMs ?? undefined : undefined,
        offerWindows: facts.sessionOfferWindows,
        offerRevision: 'offerRevision' in command.input ? command.input.offerRevision : undefined,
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
    const pendingTransfers = (reservations.value.pendingTransfers ?? []).filter(offer => transferableSessionPrincipals(result.reservations, facts.attemptAtEpochMs).includes(offer.principalId));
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

function occupiedSessionPlayers(read: GroupMutationRead, now: number): string[] {
    const lobby = read.lobbyState?.lobby?.value;
    return lobby ? allocateLobbyPlaces(lobby, now, lobby.revision + 1).seats.map(row => row.principalId)
        : (read.activeMembers ?? []).filter(member => !isGroupSpectator(member)).map(member => member.principalId);
}
