import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupPresenceSession, GroupPresenceAdmission, GroupMember } from '@shared/api/group-types.ts';
import { fenceRuntimeStateEntry } from '../../../runtime-state/guarded-batch/fence-runtime-state-entry.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { AUTH_SESSIONS_BY_SESSION_NAMESPACE } from '../../auth/persistence/auth-storage-keys.ts';
import { isExactlyAdmitted } from '../../group-state/mutation/aggregate/group-aggregate-mutation-policy.ts';
import type { RecoveryRead } from './read-event-organizer-presence.ts';

export interface OrganizerPresence {
    readonly live: Map<string, number>;
    endedAt: number;
    lastGeneration: string;
}

interface SessionObservation {
    readonly destinationOrganizer?:boolean;
    readonly input: RecoveryRead;
    readonly candidate: OrganizerPresence;
    readonly canBePresent: boolean;
    readonly member: GroupMember;
    readonly admission: GroupPresenceAdmission | undefined;
    readonly session: GroupPresenceSession;
    readonly fences: RuntimeStateGuardedBatchEffect[];
}

export async function observeOrganizerSession({ input, destinationOrganizer,candidate, canBePresent, member, admission, session, fences }: SessionObservation): Promise<void> {
    const admitted = isExactlyAdmitted(admission, session);
    let end = Math.min(session.expiresAtEpochMs, session.disconnectedAtEpochMs ?? Infinity,
        admitted ? Infinity : admission?.updatedAtEpochMs ?? session.expiresAtEpochMs,
        member.guestLease?.expiresAtEpochMs ?? Infinity,
        member.removed?.atEpochMs ?? member.left?.atEpochMs ?? member.banned?.atEpochMs ?? Infinity);
    if (!canBePresent && end > input.now) return;
    if (end > input.now && admitted && member.status === 'active' && (!member.guestLease || input.event.guestHosted||destinationOrganizer)) {
        // Grace starts at the presence end. Revoking a login does not prove an earlier disconnect.
        // A successor must additionally prove a valid login for the session taking control.
        if (member.guestLease?.courtSessionId && member.guestLease.courtSessionId !== session.sessionId) return;
        if (session.principalId !== input.event.organizerId) {
            const issued = await input.authSessions.findSessionBySessionIdEntry(session.sessionId);
            if (!issued || issued.value.clientId !== session.principalId || Boolean(issued.value.guestRoom) !== Boolean(member.guestLease)) return;
            if (issued.value.guestRoom && (!input.event.guestHosted&&!destinationOrganizer || !member.guestLease ||
                !isSameGroupRef(issued.value.guestRoom, session) ||
                (session.groupId !== input.event.lobby.groupId && member.guestLease.courtSessionId !== session.sessionId))) return;
            fences.push(fenceRuntimeStateEntry(AUTH_SESSIONS_BY_SESSION_NAMESPACE, issued.entry));
            end = Math.min(end, issued.value.expiresAtEpochMs);
        }
        if (end > input.now) {
            candidate.live.set(session.sessionId, Math.max(candidate.live.get(session.sessionId) ?? 0, end));
            return;
        }
    }
    const generation = JSON.stringify([session.groupId, session.sessionId, session.generationId]);
    if (end > candidate.endedAt || (end === candidate.endedAt && generation > candidate.lastGeneration)) {
        candidate.endedAt = Math.min(input.now, end);
        candidate.lastGeneration = generation;
    }
}
