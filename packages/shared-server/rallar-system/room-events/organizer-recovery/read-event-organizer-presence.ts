import {isSameGroupRef} from '@shared/api/api-type-utils.ts';
import { observeOrganizerSession, type OrganizerPresence } from './observe-organizer-session.ts';
import type { EventOrganizerRecovery } from '@shared/api/room-events/event-organizer-recovery.ts';
import { playerOffer } from '@shared/api/room-events/room-event-courts.ts';
import { roomGuestAccessMode } from '@shared/api/room-guests/access.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { fenceRuntimeStateEntry } from '../../../runtime-state/guarded-batch/fence-runtime-state-entry.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { GROUPS_NAMESPACE, PRESENCE_ADMISSIONS_NAMESPACE, SESSIONS_NAMESPACE } from '../../group-state/persistence/group-state-runtime-namespaces.ts';
import { groupStateInsertPresenceAdmissionDescriptor } from '../../group-state/persistence/presence/group-presence-write-descriptors.ts';
import type { RoomEventAuthority } from '../room-event-authority.ts';
import type { RoomEventActor } from '../room-event-command.ts';

export interface RecoveryRead extends RoomEventAuthority.Dependencies {
    readonly event: RoomEvent;
    readonly policy: EventOrganizerRecovery;
    readonly permitted: ReadonlySet<string>;
    readonly now: number;
    readonly actor?: RoomEventActor;
}

interface OrganizerPresenceRead {
    readonly presence: ReadonlyMap<string, OrganizerPresence>;
    readonly fences: readonly RuntimeStateGuardedBatchEffect[];
}

/** Each room read is consistent. Admission, session and membership fences join them at the event commit. */
export async function readEventOrganizerPresence(input: RecoveryRead): Promise<OrganizerPresenceRead> {
    const { event } = input;
    const presence = new Map<string, OrganizerPresence>([[event.organizerId, { live: new Map(), endedAt: event.createdAt, lastGeneration: '' }]]);
    const fences: RuntimeStateGuardedBatchEffect[] = [];
    const rooms = [event.lobby, ...event.courts.map(c => ({ ...event.lobby, groupId: c.groupId }))];
    // Collect effects in room order to avoid competing lock acquisition order across writers.
    for (const ref of rooms) await collectRoom({ input, ref, presence, fences });
    for(const {destination,grants} of event.destinations??[]){
        const organizer=grants.find(grant=>grant.principalId===event.organizerId&&grant.sessionId);
        if(organizer?.sessionId)await collectRoom({input,ref:destination.room,presence,fences,organizer:{clientId:organizer.clientId,sessionId:organizer.sessionId}});
    }
    return { presence, fences };
}

interface OrganizerRoomRead {
    readonly organizer?:{readonly clientId:string;readonly sessionId:string};
    readonly input: RecoveryRead;
    readonly ref: GroupRef;
    readonly presence: Map<string, OrganizerPresence>;
    readonly fences: RuntimeStateGuardedBatchEffect[];
}

async function collectRoom({ input, ref, presence, fences,organizer }: OrganizerRoomRead): Promise<void> {
    const room = await input.groups.readPresenceSummaryEntries(ref);
    if (!room.group || room.group.value.status !== 'active') return;
    fences.push(fenceRuntimeStateEntry(GROUPS_NAMESPACE, room.group.entry));
    const lobby = isSameGroupRef(ref,input.event.lobby);
    if (lobby) {
        for (const { value: member } of room.members) {
            if (presence.has(member.principalId) || member.status !== 'active' || input.event.removed.includes(member.principalId)) continue;
            const eligible = input.event.guestHosted
                ? !member.guestLease || roomGuestAccessMode(room.group.value, member, input.now) === 'room'
                : !member.guestLease && input.permitted.has(member.principalId);
            if (eligible) presence.set(member.principalId, { live: new Map(), endedAt: input.event.createdAt, lastGeneration: '' });
        }
    }
    for (const [hostId, candidate] of presence) {
        if(organizer&&hostId!==input.event.organizerId)continue;
        const principalId=organizer?.clientId??hostId;
        const member = room.members.find(row => row.value.principalId === principalId);
        const assignment = playerOffer(input.event, principalId);
        const canBePresent = !!organizer || lobby || !input.event.guestHosted || (assignment?.groupId === ref.groupId && assignment.deadline === null);
        // A released court still records when the incumbent left the event.
        if (!canBePresent && principalId !== input.event.organizerId) continue;
        if (!member) continue; // New membership writes also guard the group.
        const admission = room.admissions.find(row => row.value.principalId === principalId);
        if (admission) fences.push(fenceRuntimeStateEntry(PRESENCE_ADMISSIONS_NAMESPACE, admission.entry));
        else if (member.value.status === 'active') {
            const absent = groupStateInsertPresenceAdmissionDescriptor({ ...ref, principalId, admittedSessions: [], updatedAtEpochMs: input.now });
            fences.push({ ...absent, effectId: absent.namespace + ':' + absent.key });
        }
        const sessions = room.presenceSessions.filter(row => row.value.principalId === principalId);
        for (const row of sessions) {
            if(organizer&&row.value.sessionId!==organizer.sessionId)continue;
            fences.push(fenceRuntimeStateEntry(SESSIONS_NAMESPACE, row.entry));
            await observeOrganizerSession({ input, destinationOrganizer:!!organizer,candidate, canBePresent, member: member.value, admission: admission?.value, session: row.value, fences });
        }
    }
}
