import { playerOffer } from '@shared/api/room-events/room-event-courts.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { readRallarGroupDirectorAppointment, isRallarGroupDirectorSessionActive } from '@shared/api/group-director.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import { roomGuestAccessMode } from '@shared/api/room-guests/access.ts';
import { fenceRuntimeStateEntry } from '../../../runtime-state/guarded-batch/fence-runtime-state-entry.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { GroupMutationAuthorizationError } from '../../group-state/group-mutation-authority.ts';
import { isExactlyAdmitted } from '../../group-state/mutation/aggregate/group-aggregate-mutation-policy.ts';
import type { GroupStateRepository } from '../../group-state/persistence/group-state-repository.ts';
import { GROUPS_NAMESPACE, PRESENCE_ADMISSIONS_NAMESPACE, SESSIONS_NAMESPACE } from '../../group-state/persistence/group-state-runtime-namespaces.ts';
import type { RoomEventActor } from '../room-event-command.ts';

interface EventCourtAuthority {
    readonly groups: GroupStateRepository;
    readonly input: RoomEventActor & {readonly lobby: GroupRef; readonly command?: RoomEvent.Command};
    readonly event: RoomEvent | null;
    readonly guestRoom?: GroupRef;
    readonly now: number;
}

export async function readEventCourtFences({ groups, input, event, guestRoom, now }: EventCourtAuthority): Promise<readonly RuntimeStateGuardedBatchEffect[]> {
    const command = input.command;
    if (command?.action === 'release' && input.principalId !== event?.organizerId) {
        const court = { ...input.lobby, groupId: command.groupId };
        if (!event?.courts.some(candidate => candidate.groupId === court.groupId) ||
            (guestRoom && !isSameGroupRef(guestRoom, court))) {
            throw new GroupMutationAuthorizationError('Release requires the assigned court director.');
        }
        return await readCourtDirectorFences({ groups, court, actor: input, now });
    }
    else if (guestRoom && !isSameGroupRef(input.lobby, guestRoom)) {
        const assignment = event && playerOffer(event, input.principalId);
        if ((!event?.guestHosted && command && command.action !== 'accept-handover' && command.action !== 'claim-organizer') || !assignment || assignment.deadline !== null ||
            !isSameGroupRef(guestRoom, { ...input.lobby, groupId: assignment.groupId })) {
            throw new GroupMutationAuthorizationError('This guest credential belongs to another room.');
        }
        const court = guestRoom;
        const group = await groups.findGroupEntry(court);
        const member = await groups.findMember({ ...court, principalId: input.principalId });
        if (!group || !member || member.guestLease?.courtSessionId !== input.sessionId ||
            roomGuestAccessMode(group.value, member, now) !== 'room') {
            throw new GroupMutationAuthorizationError('The current claimed court credential is required.');
        }
        return [fenceRuntimeStateEntry(GROUPS_NAMESPACE, group.entry)];
    }
    return [];
}

interface CourtDirectorRead { readonly groups: GroupStateRepository; readonly court: GroupRef; readonly actor: RoomEventActor; readonly now: number; }
async function readCourtDirectorFences({ groups, court, actor, now }: CourtDirectorRead): Promise<RuntimeStateGuardedBatchEffect[]> {
    const [group, presence, admission, member] = await Promise.all([groups.findGroupEntry(court),
        groups.findPresenceEntry({ ...court, sessionId: actor.sessionId }), groups.findPresenceAdmissionEntry({ ...court, principalId: actor.principalId }),
        groups.findMember({ ...court, principalId: actor.principalId })]);
    const director = readRallarGroupDirectorAppointment(group?.value.metadata);
    if (!group || group.value.status !== 'active' || director?.principalId !== actor.principalId || director.sessionId !== actor.sessionId ||
        !presence || !admission || !member || presence.value.disconnectedAtEpochMs !== null ||
        !isRallarGroupDirectorSessionActive({ group: group.value, members: [member], activeSessions: [presence.value] }, director, now) ||
        presence.value.principalId !== actor.principalId || !isExactlyAdmitted(admission.value, presence.value)) {
        throw new GroupMutationAuthorizationError('A current court director and live appointment are required to release the court.');
    }
    return [fenceRuntimeStateEntry(GROUPS_NAMESPACE, group.entry), fenceRuntimeStateEntry(SESSIONS_NAMESPACE, presence.entry), fenceRuntimeStateEntry(PRESENCE_ADMISSIONS_NAMESPACE, admission.entry)];
}
