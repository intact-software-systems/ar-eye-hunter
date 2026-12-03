import { readGroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import { liveStandbyAdmission } from '../schedule/reservations/live-standby-allocation.ts';
import { occupiedSessionPlayers } from '../schedule/reservations/settle-scheduled-seats.ts';
import { denyGroupPolicy, GroupPolicyDeniedError } from '../policy/group-policy-result.ts';
import type { RoomLobby } from '@shared/api/room-lobbies/room-lobby.ts';
import type { GroupMutationWriteInput } from '../mutation/group-mutation-result.ts';

export function computeGroupLobbyMembership(input: GroupMutationWriteInput): RoomLobby.Command[] {
    const { command, read } = input;
    const changes: RoomLobby.Command[] = [];
    if (command.operation === 'updateGroup' && command.input.roomLobby?.operation === 'release' && command.input.actorPrincipalId) {
        changes.push({ kind: 'release', principalId: command.input.actorPrincipalId });
    }
    for (const member of input.members) {
        const principalId = member.principalId;
        const invitationControlsAccess = read.group?.value.joinMode === 'invite-only' ||
            read.lifecyclePolicy?.status === 'present' &&
                read.lifecyclePolicy.policy.admission.mode === 'manager-approval';
        if (member.status === 'invited') {
            if (invitationControlsAccess && member.invitationExpiresAtEpochMs !== null) {
                changes.push({ kind: 'limit', principalId, eligibleUntilEpochMs: member.invitationExpiresAtEpochMs });
            }
        }
        else if (command.operation === 'revokeGroupInvite' && !invitationControlsAccess) {
            continue;
        }
        else if (member.status === 'active' && member.role !== 'spectator') {
            const predecessor = principalId === read.targetMember?.principalId ? read.targetMember : read.actorMember;
            if (
                command.operation === 'createGroup' || command.operation === 'joinGroup' ||
                command.operation === 'acceptGroupInvite' ||
                predecessor?.status !== 'active' || predecessor.role === 'spectator'
            ) {
                const group = read.group?.value;
                const schedule = group && readGroupSessionSchedule(group.metadata);
                const standby = schedule?.liveStandby && group?.maxMembers && read.sessionReservations
                    ? liveStandbyAdmission({
                        schedule,reservations:read.sessionReservations.value,maxPlayers:group.maxMembers,
                        nowEpochMs:input.facts.attemptAtEpochMs,activePlayerPrincipalIds:occupiedSessionPlayers(read,input.facts.attemptAtEpochMs),
                        lobbyPolicy:read.lobbyState?.lobby?.value.policy
                    },principalId) : null;
                if (standby && !standby.canEnter) {
                    throw new GroupPolicyDeniedError(denyGroupPolicy('group-full','This standby seat is unavailable.'));
                }
                changes.push({ kind: 'reserve', principalId, ...(standby && {scheduledAdmission:true}) });
            }
        }
        else if (member.status === 'left' && principalId === command.input.actorPrincipalId) {
            changes.push({ kind: 'away', principalId });
        }
        else {
            changes.push({ kind: 'release', principalId });
        }
    }
    return changes;
}
