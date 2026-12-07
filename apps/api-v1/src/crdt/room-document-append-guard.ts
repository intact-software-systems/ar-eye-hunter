import { clientStateSessionStorageKey } from '@shared-server/rallar-system/client-state/persistence/client-state-session-storage-key.ts';
import { clientStatePrincipalStorageKey } from '@shared-server/rallar-system/client-state/persistence/client-state-principal-storage-key.ts';
import { CLIENT_STATE_PRINCIPALS_NAMESPACE, CLIENT_STATE_SESSIONS_NAMESPACE } from '@shared-server/rallar-system/client-state/persistence/client-state-runtime-namespaces.ts';
import { AUTH_SESSIONS_BY_SESSION_NAMESPACE, authSessionKey } from '@shared-server/rallar-system/auth/persistence/auth-storage-keys.ts';
import type { CrdtAppendAuthorityGuard } from '@shared-server/rallar-system/crdt/mutation/crdt-mutation-contracts.ts';
import { groupStateGroupStorageKey } from '@shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { groupStateMemberStorageKey } from '@shared-server/rallar-system/group-state/persistence/membership/group-membership-storage-key.ts';
import { groupStatePresenceSessionStorageKey } from '@shared-server/rallar-system/group-state/persistence/presence/group-presence-storage-keys.ts';
import { GROUPS_NAMESPACE, MEMBERS_NAMESPACE, SESSIONS_NAMESPACE } from '@shared-server/rallar-system/group-state/persistence/group-state-runtime-namespaces.ts';
import type { ApiCrdtGroupAuthorizationSnapshot, ApiCrdtGroupAuthorizationMember, ApiCrdtGroupAuthorizationSession }
    from './create-api-crdt-document-authorizer.ts';

import { readRoomDirectorSuccession } from '@shared/api/room-directors/room-director-succession-record.ts';

interface RoomDocumentAppendGuardInput {
    readonly directorWrite: boolean;
    readonly group: ApiCrdtGroupAuthorizationSnapshot['group'];
    readonly member: ApiCrdtGroupAuthorizationMember;
    readonly session: ApiCrdtGroupAuthorizationSession;
    readonly clientInstanceId: string;
    readonly clientExpiresAtEpochMs: number;
}

/** Recheck the accepted generation, writer and authenticating seat inside AppInbox. */
export function roomDocumentAppendGuard({
    directorWrite, group, member, session, clientInstanceId, clientExpiresAtEpochMs
}: RoomDocumentAppendGuardInput): CrdtAppendAuthorityGuard {
    const { applicationId, workspaceId, groupId } = group;
    const room = { applicationId, workspaceId, groupId };
    const { principalId } = member;
    const { sessionId } = session;
    const slots = [
        { namespace: GROUPS_NAMESPACE, key: groupStateGroupStorageKey(room),
            fields: { ...room, ownerPrincipalId: group.ownerPrincipalId, temporaryPlayerRoom: true, status: 'active', metadata: group.metadata, expiresAtEpochMs: group.expiresAtEpochMs ?? null } },
        { namespace: MEMBERS_NAMESPACE, key: groupStateMemberStorageKey({ ...room, principalId }),
            fields: { ...room, principalId, role: member.role, status: 'active', guestLease: member.guestLease ?? null } },
        { namespace: SESSIONS_NAMESPACE, key: groupStatePresenceSessionStorageKey({ ...room, sessionId }),
            fields: { ...room, principalId, sessionId, status: 'active', expiresAtEpochMs: session.expiresAtEpochMs,
                generationId: session.generationId, connectionGenerationId: session.connectionGenerationId } },
        { namespace: CLIENT_STATE_PRINCIPALS_NAMESPACE, key: clientStatePrincipalStorageKey({ applicationId, workspaceId, principalId }),
            fields: { applicationId, workspaceId, principalId, status: 'active' } },
        { namespace: CLIENT_STATE_SESSIONS_NAMESPACE, key: clientStateSessionStorageKey({ applicationId, workspaceId, principalId, clientInstanceId, sessionId }),
            fields: { applicationId, workspaceId, principalId, sessionId, clientInstanceId, generationId: session.connectionGenerationId,
                status: 'active', expiresAtEpochMs: clientExpiresAtEpochMs } },
        { namespace: AUTH_SESSIONS_BY_SESSION_NAMESPACE, key: authSessionKey(sessionId), fields: { sessionId, username: principalId } }
    ];
    const directorExpiresAt = directorWrite ? readRoomDirectorSuccession(group.metadata)?.directorLeaseExpiresAtEpochMs : undefined;
    return { slotsJson: JSON.stringify(slots), validUntilEpochMs: Math.min(directorExpiresAt ?? Infinity, clientExpiresAtEpochMs, session.expiresAtEpochMs,
        group.expiresAtEpochMs ?? Infinity, member.guestLease?.expiresAtEpochMs ?? Infinity) };
}
