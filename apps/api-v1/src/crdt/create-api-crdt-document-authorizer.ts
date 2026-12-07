import { roomDocumentAppendGuard } from './room-document-append-guard.ts';
import { roomGuestDocumentMatches, roomGuestDocumentPolicy, roomGuestDocumentId } from '@shared/crdt/room-guest-document.ts';
import type {
    ClientPrincipalRef,
    ClientPrincipalStatus,
    ClientSessionStatus,
    ClientSnapshot
} from '@shared/api/client-types.ts';
import { DEFAULT_STATE_WORKSPACE_ID } from '@shared/api/state-types.ts';

import type {
    CrdtMutationAuthorityDecision,
    CrdtMutationPublicationAuthority,
    CrdtMutationResponseAudience
} from '@shared-server/rallar-system/crdt/mutation/crdt-mutation-contracts.ts';
import type { RoomGuestLease } from '@shared/api/room-guests/invitation.ts';
import type { Group, GroupMemberStatus, GroupPresenceSession, GroupRef, GroupRole } from '@shared/api/group-types.ts';
import type { RallarCrdtDocumentRef, RallarCrdtDocumentTypePolicy } from '@shared/crdt/mod.ts';

import { type ClientStateSnapshotReadThroughCache } from '@shared-server/rallar-system/client-state/snapshot/client-state-snapshot-read-through-cache.ts';
import {
    isClientSnapshotSessionLive,
    isGroupSnapshotSessionLive
} from '@shared-server/rallar-system/presence/snapshot-presence.ts';

import type {
    CurrentMutationAuthority
} from './create-api-crdt-inbox-service.ts';

export interface ApiCrdtGroupAuthorizationMember {
    readonly principalId: string;
    readonly status: GroupMemberStatus;
    readonly role: GroupRole;
    readonly guestLease?: RoomGuestLease;
}

export interface ApiCrdtGroupAuthorizationSession {
    readonly generationId?: string;
    readonly connectionGenerationId?: string;
    readonly principalId: string;
    readonly sessionId: string;
    readonly status: GroupPresenceSession['status'];
    readonly expiresAtEpochMs: number;
}

export interface ApiCrdtGroupAuthorizationSnapshot {
    readonly group: GroupRef & Partial<Pick<Group, 'temporaryPlayerRoom' | 'metadata' | 'ownerPrincipalId' | 'status' | 'expiresAtEpochMs'>>;
    readonly members: readonly ApiCrdtGroupAuthorizationMember[];
    readonly activeSessions: readonly ApiCrdtGroupAuthorizationSession[];
}

export interface ApiCrdtClientAuthorizationPrincipal {
    readonly applicationId: string;
    readonly workspaceId: string;
    readonly principalId: string;
    readonly status: ClientPrincipalStatus;
}

export interface ApiCrdtClientAuthorizationSession {
    readonly generationId?: string;
    readonly clientInstanceId?: string;
    readonly sessionId: string;
    readonly status: ClientSessionStatus;
    readonly expiresAtEpochMs: number;
}

export interface ApiCrdtClientAuthorizationSnapshot {
    readonly principal: ApiCrdtClientAuthorizationPrincipal;
    readonly activeSessions: readonly ApiCrdtClientAuthorizationSession[];
}

export interface ApiCrdtDocumentAuthorizerDependencies {
    readonly policies?: readonly RallarCrdtDocumentTypePolicy[];
    readonly readGroupSnapshot: (
        ref: GroupRef
    ) => Promise<ApiCrdtGroupAuthorizationSnapshot | null | undefined>;
    readonly readClientSnapshot: (
        ref: ClientPrincipalRef
    ) => Promise<ApiCrdtClientAuthorizationSnapshot | null | undefined>;
    readonly nowEpochMs: () => number;
}

interface AuthorizeCurrentClientDocumentInput {
    readonly applicationId: string;
    readonly workspaceId: string | undefined;
    readonly principalId: string;
    readonly sessionId: string;
}

export interface AuthorizeCrdtDocumentAccessInput {
    readonly connectionGenerationId?: string;
    readonly access?: 'read' | 'write';
    readonly document: RallarCrdtDocumentRef;
    readonly actorPrincipalId: string;
    readonly sessionId: string;
}

export interface CurrentClientSnapshotRef {
    readonly applicationId: string;
    readonly workspaceId?: string;
    readonly principalId: string;
}

export function createApiCrdtDocumentAuthorizer(
    dependencies: ApiCrdtDocumentAuthorizerDependencies
): CurrentMutationAuthority['authorizeDocument'] {
    const authorizeDocumentAccess = createApiCrdtDocumentAccessAuthorizer(dependencies);
    return async (command, session) => {
        if (!responseAudienceMatchesDocument(command.responseAudience, command.document)) {
            return denied();
        }
        if (command.document.scope === 'room') {
            return await authorizeRoomDocument(dependencies, {
                document: command.document,
                actorPrincipalId: command.actor.principalId,
                sessionId: session.sessionId,
                connectionGenerationId: command.actor.connectionGenerationId
            }, command.operation === 'append' ? 'write' : 'admin');
        }
        return await authorizeDocumentAccess({
            document: command.document,
            actorPrincipalId: command.actor.principalId,
            sessionId: session.sessionId
        });
    };
}

export function createApiCrdtDocumentAccessAuthorizer(
    dependencies: ApiCrdtDocumentAuthorizerDependencies
): (
    input: AuthorizeCrdtDocumentAccessInput
) => Promise<CrdtMutationAuthorityDecision> {
    return async (input) => {
        const { document, actorPrincipalId, sessionId } = input;
        if (document.scope === 'room') {
            return await authorizeRoomDocument(dependencies, input, input.access ?? 'read');
        }
        if (document.scope !== 'app' && document.scope !== 'principal') return denied();
        if (document.scope === 'principal' && document.principalId !== actorPrincipalId) return denied();
        return await authorizeCurrentClientDocument(dependencies, {
            applicationId: document.applicationId, workspaceId: document.workspaceId, principalId: actorPrincipalId, sessionId
        });
    };
}

async function authorizeRoomDocument(
    dependencies: ApiCrdtDocumentAuthorizerDependencies,
    input: AuthorizeCrdtDocumentAccessInput,
    access: 'read' | 'write' | 'admin'
): Promise<CrdtMutationAuthorityDecision> {
    const roomRef = input.document.roomRef;
    if (!roomRef) {
        return denied();
    }
    const snapshot = await dependencies.readGroupSnapshot(roomRef);
    if (
        snapshot?.group.applicationId !== roomRef.applicationId ||
        snapshot.group.workspaceId !== roomRef.workspaceId ||
        snapshot.group.groupId !== roomRef.groupId
    ) {
        return denied();
    }
    const nowEpochMs = dependencies.nowEpochMs();
    const member = snapshot.members.find((candidate) =>
        candidate.principalId === input.actorPrincipalId &&
        candidate.status === 'active'
    );
    const activeSession = snapshot.activeSessions.find((candidate) =>
        candidate.principalId === input.actorPrincipalId &&
        candidate.sessionId === input.sessionId &&
        candidate.status === 'active'
    );
    const sessionIsCurrent = activeSession !== undefined && isGroupSnapshotSessionLive(activeSession, nowEpochMs);
    if (member === undefined || !sessionIsCurrent || (access !== 'read' && member.role === 'spectator')) {
        return denied();
    }
    const policy = roomGuestDocumentPolicy(input.document, dependencies.policies ?? []);
    const group = snapshot.group;
    const storedGeneration = group.metadata?.roomDocumentGeneration;
    const generation = typeof storedGeneration === 'number' ? storedGeneration : undefined;
    if (member.guestLease && !policy) return denied();
    if (policy && (!group.temporaryPlayerRoom || group.status !== 'active' ||
        (group.expiresAtEpochMs != null && group.expiresAtEpochMs <= nowEpochMs) ||
        !hasCurrentRoomSeat(member, input.sessionId, nowEpochMs) ||
        !roomGuestDocumentMatches({ document: input.document, room: roomRef, generation, access: policy }) || access === 'admin')) return denied();
    if (policy && access === 'write' && (policy === 'owner'
        ? member.principalId !== group.ownerPrincipalId
        : input.document.documentId !== roomGuestDocumentId(Number(generation), member.principalId))) return denied();
    const authorized = allowed({
        recipientScope: { applicationId: group.applicationId, workspaceId: group.workspaceId },
        admittedAudience: toAdmittedRoomAudience(snapshot, nowEpochMs, !!policy)
    });
    if (!policy) return authorized;
    const expectedGeneration = activeSession.connectionGenerationId;
    if (!expectedGeneration || (access === 'write' && !input.connectionGenerationId) ||
        (input.connectionGenerationId !== undefined && input.connectionGenerationId !== expectedGeneration)) return denied();
    const client = await dependencies.readClientSnapshot({ applicationId: group.applicationId, workspaceId: group.workspaceId,
        principalId: member.principalId });
    if (!client || client.principal.status !== 'active' || client.principal.applicationId !== group.applicationId ||
        client.principal.workspaceId !== group.workspaceId || client.principal.principalId !== member.principalId) return denied();
    const checkedAt = dependencies.nowEpochMs();
    if (!isGroupSnapshotSessionLive(activeSession, checkedAt) || !hasCurrentRoomSeat(member, input.sessionId, checkedAt) ||
        (group.expiresAtEpochMs != null && group.expiresAtEpochMs <= checkedAt)) return denied();
    const clientSession = client.activeSessions.find(candidate => candidate.sessionId === input.sessionId &&
        candidate.generationId === expectedGeneration && isClientSnapshotSessionLive(candidate, checkedAt));
    if (!clientSession?.clientInstanceId) return denied();
    return access === 'write' ? { ...authorized,
        appendGuard: roomDocumentAppendGuard({ group, member, session: activeSession, clientInstanceId: clientSession.clientInstanceId, clientExpiresAtEpochMs: clientSession.expiresAtEpochMs })
    } : authorized;
}

async function authorizeCurrentClientDocument(
    dependencies: ApiCrdtDocumentAuthorizerDependencies,
    input: AuthorizeCurrentClientDocumentInput
): Promise<CrdtMutationAuthorityDecision> {
    const { applicationId, workspaceId, principalId, sessionId } = input;
    const fullWorkspaceId = workspaceId ?? DEFAULT_STATE_WORKSPACE_ID;
    const snapshot = await dependencies.readClientSnapshot({
        applicationId,
        workspaceId: fullWorkspaceId,
        principalId
    });
    if (
        snapshot?.principal.applicationId !== applicationId ||
        snapshot.principal.workspaceId !== fullWorkspaceId ||
        snapshot.principal.principalId !== principalId ||
        snapshot.principal.status !== 'active'
    ) {
        return denied();
    }
    const nowEpochMs = dependencies.nowEpochMs();
    const activeSession = snapshot.activeSessions.find((candidate) =>
        candidate.sessionId === sessionId && candidate.status === 'active'
    );
    const active = activeSession !== undefined && isClientSnapshotSessionLive(activeSession, nowEpochMs);
    return active
        ? allowed({
            recipientScope: {
                applicationId: snapshot.principal.applicationId,
                workspaceId: snapshot.principal.workspaceId
            },
            admittedAudience: [
                ...new Set(
                    snapshot.activeSessions
                        .filter((candidate) => isClientSnapshotSessionLive(candidate, nowEpochMs))
                        .map((candidate) => candidate.sessionId)
                )
            ].sort()
        })
        : denied();
}

function toAdmittedRoomAudience(snapshot: ApiCrdtGroupAuthorizationSnapshot, nowEpochMs: number, guestAccess: boolean): readonly string[] {
    return [
        ...new Set(
            snapshot.activeSessions
                .filter((candidate) =>
                    isGroupSnapshotSessionLive(candidate, nowEpochMs) && snapshot.members.some(member =>
                        member.principalId === candidate.principalId && member.status === 'active' &&
                        (!member.guestLease || (guestAccess && hasCurrentRoomSeat(member, candidate.sessionId, nowEpochMs))))
                )
                .map((candidate) => candidate.sessionId)
        )
    ].sort();
}

function responseAudienceMatchesDocument(
    responseAudience: CrdtMutationResponseAudience,
    document: RallarCrdtDocumentRef
): boolean {
    if (responseAudience.kind !== document.scope) return false;
    switch (document.scope) {
        case 'room': return responseAudience.contextId === document.roomRef?.groupId;
        case 'principal': return responseAudience.contextId === document.principalId;
        case 'app': return responseAudience.contextId === document.applicationId;
        default: return false;
    }
}

export function findCurrentClientSnapshot(
    cache: ClientStateSnapshotReadThroughCache,
    ref: CurrentClientSnapshotRef
): ClientSnapshot | undefined {
    return cache.findByRef({
        applicationId: ref.applicationId,
        workspaceId: ref.workspaceId ?? DEFAULT_STATE_WORKSPACE_ID,
        principalId: ref.principalId
    });
}

function allowed(publicationAuthority: CrdtMutationPublicationAuthority): CrdtMutationAuthorityDecision {
    return { allowed: true, code: 'allowed', publicationAuthority };
}

function denied(): CrdtMutationAuthorityDecision {
    return { allowed: false, code: 'authorization-scope-denied', publicationAuthority: null };
}

function hasCurrentRoomSeat(member: ApiCrdtGroupAuthorizationMember, sessionId: string, now: number): boolean {
    const lease = member.guestLease;
    return !lease || (lease.admittedAtEpochMs <= now && now < lease.expiresAtEpochMs &&
        (lease.bookingSessionId === undefined || lease.bookingSessionId === sessionId) &&
        (lease.courtSessionId === undefined || lease.courtSessionId === sessionId));
}
