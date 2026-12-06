import { drawingAppendGuard } from './drawing-append-guard.ts';
import { allowsDrawingAccess, hasCurrentDrawingSeat, type DrawingAccess } from './drawing-document-access.ts';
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
import { type DrawingState, drawingEvent, DROPWORKS_DRAWING_TYPE } from '@shared/crdt/dropworks-drawing.ts';
import type { RoomGuestLease } from '@shared/api/room-guests/invitation.ts';
import type { Group, GroupMemberStatus, GroupPresenceSession, GroupRef, GroupRole } from '@shared/api/group-types.ts';
import type { RallarCrdtDocumentRef } from '@shared/crdt/mod.ts';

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
    readonly group: GroupRef & Partial<Pick<Group, 'metadata' | 'ownerPrincipalId' | 'status' | 'expiresAtEpochMs'>>;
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
    readonly sessionId: string;
    readonly status: ClientSessionStatus;
    readonly expiresAtEpochMs: number;
}

export interface ApiCrdtClientAuthorizationSnapshot {
    readonly principal: ApiCrdtClientAuthorizationPrincipal;
    readonly activeSessions: readonly ApiCrdtClientAuthorizationSession[];
}

export interface ApiCrdtDocumentAuthorizerDependencies {
    readonly readClosedDrawing?: (room: GroupRef, attempt: number) => Promise<DrawingState | null>;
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
                sessionId: session.sessionId
            }, { kind: 'write', event: command.operation === 'append' ? drawingEvent(command.update)?.value : undefined });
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
            return await authorizeRoomDocument(dependencies, input, { kind: 'read' });
        }
        if (document.scope === 'principal') {
            if (document.principalId !== actorPrincipalId) {
                return denied();
            }
            return await authorizeCurrentClientDocument(
                dependencies,
                {
                    applicationId: document.applicationId,
                    workspaceId: document.workspaceId,
                    principalId: document.principalId,
                    sessionId
                }
            );
        }
        if (document.scope === 'app') {
            return await authorizeCurrentClientDocument(
                dependencies,
                {
                    applicationId: document.applicationId,
                    workspaceId: document.workspaceId,
                    principalId: actorPrincipalId,
                    sessionId
                }
            );
        }
        return denied();
    };
}

async function authorizeRoomDocument(
    dependencies: ApiCrdtDocumentAuthorizerDependencies,
    input: AuthorizeCrdtDocumentAccessInput,
    access: DrawingAccess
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
    if (member === undefined || !sessionIsCurrent || (access.kind === 'write' && member.role === 'spectator')) {
        return denied();
    }
    const drawing = input.document.documentType === DROPWORKS_DRAWING_TYPE;
    if (member.guestLease || drawing) {
        if (!await allowsDrawingAccess({ snapshot, access, member, input, nowEpochMs, readClosedDrawing: dependencies.readClosedDrawing })) {
            return denied();
        }
    }
    const authorized = allowed({
        recipientScope: { applicationId: snapshot.group.applicationId, workspaceId: snapshot.group.workspaceId },
        admittedAudience: toAdmittedRoomAudience(snapshot, nowEpochMs, drawing)
    });
    if (!drawing || access.kind !== 'write') return authorized;
    const reserved = access.event?.kind === 'reserve' ? access.event.sessionId : undefined;
    return { ...authorized, appendGuard: drawingAppendGuard({
        snapshot, room: roomRef, actorSessionId: input.sessionId,
        reserveSessionId: typeof reserved === 'string' ? reserved : undefined, nowEpochMs
    }) };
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

function toAdmittedRoomAudience(snapshot: ApiCrdtGroupAuthorizationSnapshot, nowEpochMs: number, drawing: boolean): readonly string[] {
    return [
        ...new Set(
            snapshot.activeSessions
                .filter((candidate) =>
                    isGroupSnapshotSessionLive(candidate, nowEpochMs) && snapshot.members.some(member =>
                        member.principalId === candidate.principalId && member.status === 'active' &&
                        (!member.guestLease || (drawing && hasCurrentDrawingSeat(member, candidate.sessionId, nowEpochMs))))
                )
                .map((candidate) => candidate.sessionId)
        )
    ].sort();
}

function responseAudienceMatchesDocument(
    responseAudience: CrdtMutationResponseAudience,
    document: RallarCrdtDocumentRef
): boolean {
    if (document.scope === 'room') {
        const roomRef = document.roomRef;
        if (!roomRef) {
            return false;
        }
        return responseAudience.kind === 'room' &&
            responseAudience.contextId === roomRef.groupId;
    }
    if (document.scope === 'principal') {
        return responseAudience.kind === 'principal' &&
            responseAudience.contextId === document.principalId;
    }
    if (document.scope === 'app') {
        return responseAudience.kind === 'app' &&
            responseAudience.contextId === document.applicationId;
    }
    return false;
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
