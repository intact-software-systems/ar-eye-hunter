import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { Group, GroupRef } from '@shared/api/group-types.ts';
import { roomGuestAccessMode } from '@shared/api/room-guests/access.ts';
import { fenceRuntimeStateEntry } from '../../../runtime-state/guarded-batch/fence-runtime-state-entry.ts';
import { AUTH_SESSIONS_BY_SESSION_NAMESPACE } from '../../auth/persistence/auth-storage-keys.ts';
import type { GroupStateRepository } from '../persistence/group-state-repository.ts';
import type { AuthSessionPersistence } from '../../auth/persistence/auth-session-persistence.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { isExactlyAdmitted } from '../mutation/aggregate/group-aggregate-mutation-policy.ts';
import { GROUPS_NAMESPACE, PRESENCE_ADMISSIONS_NAMESPACE, SESSIONS_NAMESPACE } from '../persistence/group-state-runtime-namespaces.ts';
import { isLiveGroupPresenceSession } from '../policy/group-policy-primitives.ts';


interface ReadPresentGroupParticipant {
    readonly groups: GroupStateRepository;
    readonly authSessions: Pick<AuthSessionPersistence, 'findSessionBySessionIdEntry'>;
    readonly scope: GroupRef;
    readonly player: string;
    readonly now: number;
    readonly sessionId?: string;
    readonly allowSpectator: boolean;
}

export interface PresentGroupParticipant {
    readonly group: Group;
    readonly fences: readonly RuntimeStateGuardedBatchEffect[];
}

/** Commit these fences with an offer to this player, or with an appointment to this specific browser. */
export async function readPresentGroupParticipant({ groups, authSessions, scope, player, now, sessionId, allowSpectator }: ReadPresentGroupParticipant): Promise<PresentGroupParticipant | null> {
    const observed = await groups.readPresenceSummaryEntries(scope);
    const group = observed.group;
    const member = observed.members.find(row => row.value.principalId === player)?.value;
    const admission = observed.admissions.find(row => row.value.principalId === player);
    if (group?.value.status === 'active' && member?.status === 'active' && (allowSpectator || member.role !== 'spectator') && admission &&
        (!member.guestLease || roomGuestAccessMode(group.value, member, now) === 'room')) {
        for (const present of observed.presenceSessions) {
            if ((sessionId && present.value.sessionId !== sessionId) || !isExactlyAdmitted(admission.value, present.value) || !isLiveGroupPresenceSession(present.value, now)) continue;
            if (member.guestLease?.courtSessionId && member.guestLease.courtSessionId !== present.value.sessionId) continue;
            const issued = await authSessions.findSessionBySessionIdEntry(present.value.sessionId);
            if (issued?.value.clientId !== player || Boolean(issued.value.guestRoom) !== Boolean(member.guestLease) || issued.value.expiresAtEpochMs <= now || (issued.value.guestRoom && !isSameGroupRef(issued.value.guestRoom, scope))) continue;
            return { group: group.value, fences: [fenceRuntimeStateEntry(GROUPS_NAMESPACE, group.entry), fenceRuntimeStateEntry(PRESENCE_ADMISSIONS_NAMESPACE, admission.entry),
                fenceRuntimeStateEntry(SESSIONS_NAMESPACE, present.entry), fenceRuntimeStateEntry(AUTH_SESSIONS_BY_SESSION_NAMESPACE, issued.entry)] };
        }
    }
    return null;
}
