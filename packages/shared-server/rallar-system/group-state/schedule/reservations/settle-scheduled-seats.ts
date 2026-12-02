import { allocateScheduledSeats } from './group-session-reservations.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { toGroupSessionTiming } from '@shared/api/group-sessions/group-session-schedule.ts';
import { isGroupSpectator } from '@shared/api/group-spectating.ts';
import { allocateLobbyPlaces } from '@shared/api/room-lobbies/room-lobby-allocation.ts';
import type { GroupMutationRead } from '../../mutation/group-mutation-contracts.ts';
import { noOp, rejected } from '../../mutation/group-mutation-result.ts';
import { computeSessionWrite, type GroupSessionMutation } from '../group-session-write.ts';
import { withPendingTransfers } from './group-session-reservation-storage.ts';
import { transferableSessionPrincipals } from './group-session-waitlist.ts';

export function settleScheduledSeats(
    { command, read, facts, stored, schedule }: Pick<
        GroupSessionMutation,
        'command' | 'read' | 'facts' | 'stored' | 'schedule'
    >,
    deadline: Extract<GroupSessionMutation['command']['input'], { action: 'settle-waitlist'; }>
) {
    if (facts.internalAuthority !== 'session-seat-deadline') {
        return rejected({
            command,
            read,
            facts,
            rejectionCode: 'group-mutation-rejected',
            message: 'Scheduled seat settlement requires its deadline worker.'
        });
    }
    const due = deadline.dueAtEpochMs;
    const reservations = read.sessionReservations;
    if (!reservations) throw new TypeError('Settlement requires scheduled seats.');
    const timing = toGroupSessionTiming(schedule, facts.attemptAtEpochMs);
    const standbyBoundary = schedule.liveStandby && (due === timing.lobbyOpensAtEpochMs ||
        due === timing.reservationsExpireAtEpochMs || due === reservations.value.standbyPriorityUntilEpochMs ||
        (deadline.lobbyActivationId !== undefined && deadline.lobbyActivationId === read.lobbyState?.lobby?.value.activationId));
    if (
        stored.value.created.atEpochMs !== deadline.groupCreatedAtEpochMs ||
        deadline.expectedScheduleRevision !== schedule.revision ||
        (!standbyBoundary && !reservations.value.waitlist?.some((row) =>
            'expiresAtEpochMs' in row && row.expiresAtEpochMs === due
        ))
    ) {
        return noOp(command, read, facts);
    }
    if (facts.attemptAtEpochMs < deadline.dueAtEpochMs) {
        throw new TypeError('Scheduled seat settlement arrived before its deadline.');
    }
    if (!read.activeMembers || stored.value.maxMembers === null) {
        throw new TypeError('Scheduled settlement requires the active player roster.');
    }
    const seats = allocateScheduledSeats({
        schedule,
        lobbyPolicy: read.lobbyState?.lobby?.value.policy,
        reservations: reservations.value,
        allocationRevision: stored.value.snapshotVersion + 1,
        nowEpochMs: facts.attemptAtEpochMs,
        cutoffEpochMs: read.lobbyState?.lobby?.value.registration.atEpochMs ?? undefined,
        maxPlayers: stored.value.maxMembers,
        activePlayerPrincipalIds: occupiedSessionPlayers(read, facts.attemptAtEpochMs)
    });
    if (jsonEquals(seats,reservations.value)) return noOp(command,read,facts);
    const transfers = (reservations.value.pendingTransfers ?? []).filter((offer) =>
        transferableSessionPrincipals(seats, facts.attemptAtEpochMs).includes(offer.principalId)
    );
    return computeSessionWrite({ command, read, facts, stored, reservations }, {
        schedule,
        reservations: withPendingTransfers({ ...command.aggregateRef, ...seats }, transfers),
        editsSchedule: false,
        intentEffects: []
    });
}

export function occupiedSessionPlayers(read: GroupMutationRead, now: number): string[] {
    const lobby = read.lobbyState?.lobby?.value;
    return lobby
        ? allocateLobbyPlaces(lobby, now, lobby.revision + 1).seats.map((row) => row.principalId)
        : (read.activeMembers ?? []).filter((member) => !isGroupSpectator(member)).map((member) => member.principalId);
}
