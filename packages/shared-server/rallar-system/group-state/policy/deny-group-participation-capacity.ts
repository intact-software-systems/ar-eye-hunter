import type { GroupPolicyResult } from '@shared/api/group-policy-types.ts';
import { readGroupSessionSchedule, toGroupSessionTiming } from '@shared/api/group-sessions/group-session-schedule.ts';
import { countGroupPlayers, isGroupSpectator, readGroupSpectatorCapacity } from '@shared/api/group-spectating.ts';
import type { GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';
import { readRoomLobbyPolicy } from '@shared/api/room-lobbies/room-lobby-policy.ts';
import { liveStandbyAdmission } from '../schedule/reservations/live-standby-allocation.ts';
import { countGroupSessionOccupiedSeats } from '../schedule/reservations/count-group-session-occupied-seats.ts';
import type { GroupSessionReservations } from '../schedule/reservations/group-session-reservations.ts';
import type { GroupPolicyCapacityConfig } from './group-membership-admission-policy.ts';
import { denyGroupPolicy } from './group-policy-result.ts';

interface DenyGroupParticipationCapacityInput {
    readonly snapshot: GroupSnapshot;
    readonly member: GroupMember | undefined;
    readonly role: GroupMember['role'];
    readonly capacity: GroupPolicyCapacityConfig | undefined;
    readonly targetPrincipalId: string;
    readonly sessionReservations: GroupSessionReservations | undefined;
    readonly nowEpochMs: number | undefined;
}

export function denyGroupParticipationCapacity(
    admission: DenyGroupParticipationCapacityInput
): GroupPolicyResult | undefined {
    const { snapshot, member, role, capacity } = admission;
    const spectator = role === 'spectator';
    if (member?.status === 'active' && (member.role === 'spectator') === spectator) {
        return undefined;
    }
    if (spectator && (member?.role === 'owner' || member?.role === 'admin')) {
        return denyGroupPolicy('forbidden-role', 'Transfer ownership or demote before watching.');
    }
    if (!spectator && readRoomLobbyPolicy(snapshot.group.metadata)) {
        return undefined; // The private lobby seats are checked in the admitting transaction.
    }
    const schedule = readGroupSessionSchedule(snapshot.group.metadata);
    if (!spectator && schedule?.liveStandby && admission.nowEpochMs !== undefined && snapshot.group.maxMembers !== null && admission.sessionReservations) {
        const standby = liveStandbyAdmission({schedule,reservations:admission.sessionReservations,
            maxPlayers:snapshot.group.maxMembers,activePlayerPrincipalIds:snapshot.members.filter(row=>row.status==='active' && !isGroupSpectator(row)).map(row=>row.principalId),
            nowEpochMs:admission.nowEpochMs,lobbyPolicy:readRoomLobbyPolicy(snapshot.group.metadata) ?? undefined},admission.targetPrincipalId);
        if (standby) return standby.canEnter ? undefined : denyGroupPolicy('group-full','This standby seat is unavailable.');
    }
    const cap = spectator
        ? readGroupSpectatorCapacity(snapshot.group.metadata)
        : snapshot.group.maxMembers ?? capacity?.defaultMaxMembers ?? null;
    const count = spectator
        ? snapshot.members.filter(isGroupSpectator).length
        : countPlayerSeatsBeforeAdmission(admission);
    return cap !== null && count >= cap
        ? denyGroupPolicy(
            'group-full',
            spectator ? 'Spectator capacity has been reached.' : 'Player capacity has been reached.'
        )
        : undefined;
}

function countPlayerSeatsBeforeAdmission(admission: DenyGroupParticipationCapacityInput): number {
    const schedule = readGroupSessionSchedule(admission.snapshot.group.metadata);
    if (schedule === null) {
        return countGroupPlayers(admission.snapshot);
    }
    if (admission.sessionReservations === undefined || admission.nowEpochMs === undefined) {
        throw new TypeError('Scheduled player admission requires its reservation read and current attempt clock');
    }
    const activePlayerPrincipalIds = admission.snapshot.members
        .filter((member) => member.status === 'active' && member.role !== 'spectator')
        .map((member) => member.principalId);
    if (activePlayerPrincipalIds.length !== countGroupPlayers(admission.snapshot)) {
        throw new TypeError('Scheduled player admission requires the complete active roster');
    }
    const count = countGroupSessionOccupiedSeats({
        schedule,
        reservations: admission.sessionReservations,
        maxPlayers: admission.snapshot.group.maxMembers ?? undefined,
        activePlayerPrincipalIds,
        nowEpochMs: admission.nowEpochMs
    });
    const phase = toGroupSessionTiming(schedule, admission.nowEpochMs).phase;
    const exchangesReservation = phase !== 'cancelled' && phase !== 'reservations-expired' &&
        admission.sessionReservations.principalIds.includes(admission.targetPrincipalId);
    return count - (exchangesReservation ? 1 : 0);
}
