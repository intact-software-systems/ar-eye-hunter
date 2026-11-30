import type { EventOrganizerRecovery } from '@shared/api/room-events/event-organizer-recovery.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { playerOffer } from '@shared/api/room-events/room-event-courts.ts';
import { roomGuestAccessMode } from '@shared/api/room-guests/access.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import type { GroupRef, GroupPresenceSession, GroupPresenceAdmission, GroupMember } from '@shared/api/group-types.ts';
import { fenceRuntimeStateEntry } from '../../../runtime-state/guarded-batch/fence-runtime-state-entry.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { AUTH_SESSIONS_BY_SESSION_NAMESPACE } from '../../auth/persistence/auth-storage-keys.ts';
import { isExactlyAdmitted } from '../../group-state/mutation/aggregate/group-aggregate-mutation-policy.ts';
import { GROUPS_NAMESPACE, PRESENCE_ADMISSIONS_NAMESPACE, SESSIONS_NAMESPACE } from '../../group-state/persistence/group-state-runtime-namespaces.ts';
import { groupStateInsertPresenceAdmissionDescriptor } from '../../group-state/persistence/presence/group-presence-write-descriptors.ts';
import type { RoomEventAuthority } from '../room-event-authority.ts';
import type { RoomEventActor } from '../room-event-command.ts';

interface EventStaffPresence {
    readonly live: Map<string, number>;
    endedAt: number;
    lastGeneration: string;
}

export interface RecoveryRead extends RoomEventAuthority.Dependencies {
    readonly event: RoomEvent;
    readonly policy: EventOrganizerRecovery;
    readonly permitted: ReadonlySet<string>;
    readonly now: number;
    readonly actor?: RoomEventActor;
}

interface EventStaffPresenceRead {
    readonly presence: ReadonlyMap<string, EventStaffPresence>;
    readonly fences: readonly RuntimeStateGuardedBatchEffect[];
}

/** Each room read is consistent. Admission, session and membership fences join them at the event commit. */
export async function readEventStaffPresence(input: RecoveryRead): Promise<EventStaffPresenceRead> {
    const { event } = input;
    const presence = new Map<string, EventStaffPresence>([[event.organizerId, { live: new Map(), endedAt: event.createdAt, lastGeneration: '' }]]);
    const fences: RuntimeStateGuardedBatchEffect[] = [];
    const rooms = [event.lobby, ...event.courts.map(c => ({ ...event.lobby, groupId: c.groupId }))];
    // Collect effects in room order to avoid competing lock acquisition order across writers.
    for (const ref of rooms) await collectRoom({ input, ref, presence, fences });
    return { presence, fences };
}

interface StaffRoomRead {
    readonly input: RecoveryRead;
    readonly ref: GroupRef;
    readonly presence: Map<string, EventStaffPresence>;
    readonly fences: RuntimeStateGuardedBatchEffect[];
}

async function collectRoom({ input, ref, presence, fences }: StaffRoomRead): Promise<void> {
    const room = await input.groups.readPresenceSummaryEntries(ref);
    if (!room.group || room.group.value.status !== 'active') return;
    fences.push(fenceRuntimeStateEntry(GROUPS_NAMESPACE, room.group.entry));
    const lobby = ref.groupId === input.event.lobby.groupId;
    if (lobby) {
        for (const { value: member } of room.members) {
            if (presence.has(member.principalId) || member.status !== 'active' || input.event.removed.includes(member.principalId)) continue;
            const eligible = input.event.guestHosted
                ? !member.guestLease || roomGuestAccessMode(room.group.value, member, input.now) === 'room'
                : !member.guestLease && input.permitted.has(member.principalId);
            if (eligible) presence.set(member.principalId, { live: new Map(), endedAt: input.event.createdAt, lastGeneration: '' });
        }
    }
    for (const [principalId, staff] of presence) {
        const member = room.members.find(row => row.value.principalId === principalId);
        if (!lobby && input.event.guestHosted) {
            const assignment = playerOffer(input.event, principalId);
            if (assignment?.groupId !== ref.groupId || assignment.deadline !== null) continue;
        }
        if (!member) continue; // New membership writes also guard the group.
        const admission = room.admissions.find(row => row.value.principalId === principalId);
        if (admission) fences.push(fenceRuntimeStateEntry(PRESENCE_ADMISSIONS_NAMESPACE, admission.entry));
        else if (member.value.status === 'active') {
            const absent = groupStateInsertPresenceAdmissionDescriptor({ ...ref, principalId, admittedSessions: [], updatedAtEpochMs: input.now });
            fences.push({ ...absent, effectId: absent.namespace + ':' + absent.key });
        }
        const sessions = room.presenceSessions.filter(row => row.value.principalId === principalId);
        for (const row of sessions) {
            fences.push(fenceRuntimeStateEntry(SESSIONS_NAMESPACE, row.entry));
            await observeSession({ input, staff, member: member.value, admission: admission?.value, session: row.value, fences });
        }
    }
}

interface SessionObservation {
    readonly input: RecoveryRead;
    readonly staff: EventStaffPresence;
    readonly member: GroupMember;
    readonly admission: GroupPresenceAdmission | undefined;
    readonly session: GroupPresenceSession;
    readonly fences: RuntimeStateGuardedBatchEffect[];
}

async function observeSession({ input, staff, member, admission, session, fences }: SessionObservation): Promise<void> {
    const admitted = isExactlyAdmitted(admission, session);
    let end = Math.min(session.expiresAtEpochMs, session.disconnectedAtEpochMs ?? Infinity,
        admitted ? Infinity : admission?.updatedAtEpochMs ?? session.expiresAtEpochMs,
        member.guestLease?.expiresAtEpochMs ?? Infinity,
        member.removed?.atEpochMs ?? member.left?.atEpochMs ?? member.banned?.atEpochMs ?? Infinity);
    if (end > input.now && admitted && member.status === 'active' && (!member.guestLease || input.event.guestHosted)) {
        // Grace starts at the presence end. Revoking a login does not prove an earlier disconnect.
        // A successor must additionally prove a valid login for the session taking control.
        if (member.guestLease || session.principalId !== input.event.organizerId) {
            const issued = await input.authSessions.findSessionBySessionIdEntry(session.sessionId);
            if (!issued || issued.value.clientId !== session.principalId) return;
            if (issued.value.guestRoom && (!input.event.guestHosted || !member.guestLease ||
                !isSameGroupRef(issued.value.guestRoom, session) ||
                (session.groupId !== input.event.lobby.groupId && member.guestLease.courtSessionId !== session.sessionId))) return;
            fences.push(fenceRuntimeStateEntry(AUTH_SESSIONS_BY_SESSION_NAMESPACE, issued.entry));
            end = Math.min(end, issued.value.expiresAtEpochMs);
        }
        if (end > input.now) {
            staff.live.set(session.sessionId, Math.max(staff.live.get(session.sessionId) ?? 0, end));
            return;
        }
    }
    const generation = JSON.stringify([session.groupId, session.sessionId, session.generationId]);
    if (end > staff.endedAt || (end === staff.endedAt && generation > staff.lastGeneration)) {
        staff.endedAt = Math.min(input.now, end);
        staff.lastGeneration = generation;
    }
}
