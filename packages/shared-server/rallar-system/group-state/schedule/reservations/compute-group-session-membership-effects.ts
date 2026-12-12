import { allocateScheduledSeats } from './group-session-reservations.ts';
import { readGroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import { isGroupSpectator } from '@shared/api/group-spectating.ts';
import { DEPARTED_GROUP_MEMBER_STATUSES, type Group } from '@shared/api/group-types.ts';
import { allocateLobbyPlaces } from '@shared/api/room-lobbies/room-lobby-allocation.ts';
import { changeRoomLobby } from '@shared/api/room-lobbies/room-lobby.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { computeGroupLobbyMembership } from '../../lobby/compute-group-lobby-membership.ts';
import type {
    GroupMutationDomainWrite
} from '../../mutation/group-mutation-contracts.ts';
import type { GroupMutationWriteInput } from '../../mutation/group-mutation-result.ts';
import { groupSessionIntentPrincipal } from '../../mutation/read/group-mutation-read-scope.ts';
import { GROUP_SESSION_INTENTS_NAMESPACE, groupSessionIntentKey } from '../group-session-intent-storage.ts';
import { withPendingTransfers, withScheduledDeviceConsents } from './group-session-reservation-storage.ts';
import {
    replaceSessionWaitlist,
    transferableSessionPrincipals
} from './group-session-waitlist.ts';

/** Membership and private session capacity/discovery commit together behind the same group CAS. */
export function computeGroupSessionMembershipEffects(
    input: GroupMutationWriteInput,
    group: Group
): Pick<GroupMutationDomainWrite, 'sessionIntentEffects' | 'sessionReservationWrite'> {
    const { command, read, facts, members } = input;
    const reservations = read.sessionReservations;
    if (reservations === null) {
        return { sessionIntentEffects: [], sessionReservationWrite: null };
    }
    // Joining claims a seat; leaving or revoked access releases an unclaimed seat. Watching alone does neither.
    const released = new Set(
        members.filter((member) =>
            (member.status === 'active' && !isGroupSpectator(member)) ||
            DEPARTED_GROUP_MEMBER_STATUSES.some((status) => status === member.status)
        ).map((member) => member.principalId)
    );
    const principalIds = reservations.value.principalIds.filter((principalId) => !released.has(principalId));
    const waitlist = reservations.value.waitlist;
    const schedule = group.maxMembers && readGroupSessionSchedule(group.metadata);
    let next = { ...reservations.value, principalIds };
    if (
        waitlist && schedule && group.maxMembers && !input.sessionReservationWrite &&
        (members.length || command.operation === 'updateGroup')
    ) {
        const lobby = input.revisedLobby ?? read.lobbyState?.lobby?.value;
        const now = facts.attemptAtEpochMs;
        let activePlayers: string[];
        if (lobby) {
            const projected = computeGroupLobbyMembership(input).reduce(
                (current, change) => changeRoomLobby(current, change, now).lobby,
                lobby
            );
            activePlayers = allocateLobbyPlaces(projected, now, projected.revision + 1).seats.map((row) =>
                row.principalId
            );
        }
        else {
            if (!read.activeMembers) {
                throw new TypeError('Scheduled membership changes require a complete active roster.');
            }
            const projected = new Map(read.activeMembers.map((row) => [row.principalId, row]));
            for (const row of members) {
                projected.set(row.principalId, row);
            }
            activePlayers = [...projected.values()].filter((row) => row.status === 'active' && !isGroupSpectator(row))
                .map((row) => row.principalId);
        }
        const eligible = waitlist.filter((row) => !released.has(row.principalId));
        const allocated = allocateScheduledSeats({
            reservations: replaceSessionWaitlist(next, eligible),
            schedule,
            maxPlayers: group.maxMembers,
            lobbyPolicy: lobby?.policy,
            allocationRevision: group.snapshotVersion,
            cutoffEpochMs: lobby?.registration.atEpochMs ?? undefined,
            activePlayerPrincipalIds: activePlayers,
            nowEpochMs: now
        });
        next = { ...command.aggregateRef, ...allocated, principalIds: [...allocated.principalIds] };
    }
    const transferable = new Set(transferableSessionPrincipals(next, facts.attemptAtEpochMs));
    const candidate = withPendingTransfers(
        withScheduledDeviceConsents(next, reservations.value.alerts),
        (reservations.value.pendingTransfers ?? []).filter((row) => transferable.has(row.principalId))
    );
    const principalId = groupSessionIntentPrincipal(command);
    const needsInterest = principalId !== null && read.sessionIntent === null &&
        members.some((member) => member.principalId === principalId && member.status === 'active');
    return {
        sessionReservationWrite: jsonEquals(candidate, reservations.value)
            ? null
            : { value: candidate, expectedRevision: reservations.entry.revision },
        sessionIntentEffects: needsInterest
            ? [{
                effectId: 'session-interest',
                operation: 'insert',
                namespace: GROUP_SESSION_INTENTS_NAMESPACE,
                key: groupSessionIntentKey(command.aggregateRef, principalId),
                expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP,
                value: JSON.stringify({
                    ...command.aggregateRef,
                    principalId,
                    reviewedScheduleRevision: reservations.value.scheduleRevision
                })
            }]
            : []
    };
}
