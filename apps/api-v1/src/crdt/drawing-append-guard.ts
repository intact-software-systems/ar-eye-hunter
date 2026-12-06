import type { GroupRef } from '@shared/api/group-types.ts';
import { AUTH_SESSIONS_BY_SESSION_NAMESPACE, authSessionKey } from '@shared-server/rallar-system/auth/persistence/auth-storage-keys.ts';
import type { CrdtAppendAuthorityGuard } from '@shared-server/rallar-system/crdt/mutation/crdt-mutation-contracts.ts';
import { groupStateGroupStorageKey } from '@shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { groupStateMemberStorageKey } from '@shared-server/rallar-system/group-state/persistence/membership/group-membership-storage-key.ts';
import { groupStatePresenceSessionStorageKey } from '@shared-server/rallar-system/group-state/persistence/presence/group-presence-storage-keys.ts';
import { GROUPS_NAMESPACE, MEMBERS_NAMESPACE, SESSIONS_NAMESPACE } from '@shared-server/rallar-system/group-state/persistence/group-state-runtime-namespaces.ts';
import { isGroupSnapshotSessionLive } from '@shared-server/rallar-system/presence/snapshot-presence.ts';
import type { ApiCrdtGroupAuthorizationSnapshot } from './create-api-crdt-document-authorizer.ts';
import { hasCurrentDrawingSeat } from './drawing-document-access.ts';

interface DrawingAppendGuardInput {
    readonly snapshot: ApiCrdtGroupAuthorizationSnapshot;
    readonly room: GroupRef;
    readonly actorSessionId: string;
    readonly reserveSessionId?: string;
    readonly nowEpochMs: number;
}

/** The AppInbox insert rechecks these exact slot values and their earliest deadline before accepting ink. */
export function drawingAppendGuard({ snapshot, room, actorSessionId, reserveSessionId, nowEpochMs }: DrawingAppendGuardInput): CrdtAppendAuthorityGuard {
    const group = snapshot.group;
    const host = snapshot.members.find(member => member.principalId === group.ownerPrincipalId && member.status === 'active');
    const hostPresence = host && snapshot.activeSessions.find(session => session.principalId === host.principalId &&
        isGroupSnapshotSessionLive(session, nowEpochMs) && hasCurrentDrawingSeat(host, session.sessionId, nowEpochMs));
    if (!hostPresence) throw new TypeError('Authorized drawing append requires an active host.');
    const sessions = new Set([actorSessionId, hostPresence.sessionId]);
    if (reserveSessionId) sessions.add(reserveSessionId);
    const slots: { namespace: string; key: string; fields: object }[] = [{
        namespace: GROUPS_NAMESPACE, key: groupStateGroupStorageKey(room),
        fields: { ...room, ownerPrincipalId: group.ownerPrincipalId, status: 'active', metadata: group.metadata, expiresAtEpochMs: group.expiresAtEpochMs ?? null }
    }];
    let validUntilEpochMs = group.expiresAtEpochMs ?? Number.MAX_SAFE_INTEGER;
    for (const sessionId of sessions) {
        const session = snapshot.activeSessions.find(seat => seat.sessionId === sessionId);
        const member = snapshot.members.find(member => member.principalId === session?.principalId);
        if (!session || !member) throw new TypeError('Authorized drawing append requires its admitted seats.');
        const principalId = member.principalId;
        slots.push(
            { namespace: MEMBERS_NAMESPACE, key: groupStateMemberStorageKey({ ...room, principalId }),
                fields: { ...room, principalId, role: member.role, status: 'active', guestLease: member.guestLease ?? null } },
            { namespace: SESSIONS_NAMESPACE, key: groupStatePresenceSessionStorageKey({ ...room, sessionId }),
                fields: { ...room, principalId, sessionId, status: 'active', expiresAtEpochMs: session.expiresAtEpochMs,
                    generationId: session.generationId, connectionGenerationId: session.connectionGenerationId } },
            { namespace: AUTH_SESSIONS_BY_SESSION_NAMESPACE, key: authSessionKey(sessionId),
                fields: { sessionId, username: principalId } }
        );
        validUntilEpochMs = Math.min(validUntilEpochMs, session.expiresAtEpochMs, member.guestLease?.expiresAtEpochMs ?? validUntilEpochMs);
    }
    return { slotsJson: JSON.stringify(slots), validUntilEpochMs };
}
