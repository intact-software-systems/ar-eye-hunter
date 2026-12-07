import { roomGuestDocumentId, roomGuestDocumentMatches } from '@shared/crdt/room-guest-document.ts';
import type { RallarCrdtDocumentTypePolicy } from '@shared/crdt/crdt-feature-policy.ts';
import { isClientSnapshotSessionLive, isGroupSnapshotSessionLive } from '@shared-server/rallar-system/presence/snapshot-presence.ts';
import type {
    ApiCrdtClientAuthorizationSession,
    ApiCrdtDocumentAuthorizerDependencies,
    ApiCrdtGroupAuthorizationMember,
    ApiCrdtGroupAuthorizationSession,
    ApiCrdtGroupAuthorizationSnapshot,
    AuthorizeCrdtDocumentAccessInput
} from './create-api-crdt-document-authorizer.ts';

interface RoomDocumentSessionRead {
    readonly dependencies: ApiCrdtDocumentAuthorizerDependencies;
    readonly group: ApiCrdtGroupAuthorizationSnapshot['group'];
    readonly member: ApiCrdtGroupAuthorizationMember;
    readonly activeSession: ApiCrdtGroupAuthorizationSession;
    readonly input: AuthorizeCrdtDocumentAccessInput;
    readonly access: 'read' | 'write' | 'admin';
    readonly policy: NonNullable<RallarCrdtDocumentTypePolicy['roomGuestAccess']>;
    readonly nowEpochMs: number;
}

/** Check the room binding first, then recheck the seat against the current client connection. */
export async function readAuthorizedRoomDocumentSession({
    dependencies, group, member, activeSession, input, access, policy, nowEpochMs
}: RoomDocumentSessionRead): Promise<ApiCrdtClientAuthorizationSession | undefined> {
    const generation = group.metadata?.roomDocumentGeneration;
    if (typeof generation !== 'number' || access === 'admin' || !group.temporaryPlayerRoom || group.status !== 'active' ||
        !roomGuestDocumentMatches({ document: input.document, room: group, generation, access: policy }) ||
        (group.expiresAtEpochMs != null && group.expiresAtEpochMs <= nowEpochMs) ||
        !hasCurrentRoomSeat(member, input.sessionId, nowEpochMs)) return undefined;
    if (access === 'write') {
        const writer = policy === 'owner' ? member.principalId === group.ownerPrincipalId
            : input.document.documentId === roomGuestDocumentId(generation, member.principalId);
        if (!writer || !input.connectionGenerationId) return undefined;
    }
    const expectedGeneration = activeSession.connectionGenerationId;
    if (!expectedGeneration || (input.connectionGenerationId !== undefined && input.connectionGenerationId !== expectedGeneration)) {
        return undefined;
    }
    const client = await dependencies.readClientSnapshot({
        applicationId: group.applicationId, workspaceId: group.workspaceId, principalId: member.principalId
    });
    if (!client || client.principal.status !== 'active' || client.principal.applicationId !== group.applicationId ||
        client.principal.workspaceId !== group.workspaceId || client.principal.principalId !== member.principalId) return undefined;
    const checkedAt = dependencies.nowEpochMs();
    if (!isGroupSnapshotSessionLive(activeSession, checkedAt) || !hasCurrentRoomSeat(member, input.sessionId, checkedAt) ||
        (group.expiresAtEpochMs != null && group.expiresAtEpochMs <= checkedAt)) return undefined;
    return client.activeSessions.find(candidate => candidate.sessionId === input.sessionId &&
        candidate.generationId === expectedGeneration && isClientSnapshotSessionLive(candidate, checkedAt));
}

export function hasCurrentRoomSeat(member: ApiCrdtGroupAuthorizationMember, sessionId: string, now: number): boolean {
    const lease = member.guestLease;
    return !lease || (lease.admittedAtEpochMs <= now && now < lease.expiresAtEpochMs &&
        (lease.bookingSessionId === undefined || lease.bookingSessionId === sessionId) &&
        (lease.courtSessionId === undefined || lease.courtSessionId === sessionId));
}
