import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { roomGuestAccessMode } from '@shared/api/room-guests/access.ts';
import { fenceRuntimeStateEntry } from '../../../runtime-state/guarded-batch/fence-runtime-state-entry.ts';
import { AUTH_SESSIONS_BY_SESSION_NAMESPACE } from '../../auth/persistence/auth-storage-keys.ts';
import { GroupMutationAuthorizationError } from '../group-mutation-authority.ts';
import { isExactlyAdmitted } from '../mutation/aggregate/group-aggregate-mutation-policy.ts';
import { GROUPS_NAMESPACE, PRESENCE_ADMISSIONS_NAMESPACE, SESSIONS_NAMESPACE } from '../persistence/group-state-runtime-namespaces.ts';
import { isLiveGroupPresenceSession } from '../policy/group-policy-primitives.ts';
import type { GroupSessionSeriesService } from './group-session-series-service.ts';

/** A host offer names a player. Acceptance binds the appointment to the exact present browser. */
export async function readSeriesHostPresence(deps: GroupSessionSeriesService.Dependencies, room: GroupRef, player: string, now: number, sessionId?: string) {
    const observed = await deps.groups.readPresenceSummaryEntries(room);
    const group = observed.group;
    const member = observed.members.find(row => row.value.principalId === player)?.value;
    const admission = observed.admissions.find(row => row.value.principalId === player);
    if (group?.value.status === 'active' && member?.status === 'active' && member.role !== 'spectator' && admission &&
        (!member.guestLease || roomGuestAccessMode(group.value, member, now) === 'room')) {
        for (const present of observed.presenceSessions) {
            if ((sessionId && present.value.sessionId !== sessionId) || !isExactlyAdmitted(admission.value, present.value) || !isLiveGroupPresenceSession(present.value, now)) continue;
            const issued = await deps.authSessions.findSessionBySessionIdEntry(present.value.sessionId);
            if (issued?.value.clientId !== player || issued.value.expiresAtEpochMs <= now || (issued.value.guestRoom && !isSameGroupRef(issued.value.guestRoom, room))) continue;
            return { group: group.value, fences: [fenceRuntimeStateEntry(GROUPS_NAMESPACE, group.entry), fenceRuntimeStateEntry(PRESENCE_ADMISSIONS_NAMESPACE, admission.entry),
                fenceRuntimeStateEntry(SESSIONS_NAMESPACE, present.entry), fenceRuntimeStateEntry(AUTH_SESSIONS_BY_SESSION_NAMESPACE, issued.entry)] };
        }
    }
    throw new GroupMutationAuthorizationError('The proposed host must occupy a seat and be present in this occurrence.');
}
