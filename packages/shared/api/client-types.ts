import type { ApiJsonObject } from './api-json-value.ts';
import {
    requireEpoch,
    requireExactKeys,
    requireNullableEpoch,
    requireRecord,
    requireString
} from './exact-object-decoding.ts';
import type { MutationActor } from './mutation-actor.ts';

export type ApplicationId = string;
export type WorkspaceId = string;
export type PrincipalId = string;
export type ClientInstanceId = string;
export type SessionId = string;
export type ActorId = string;

export type ClientPrincipalStatus =
    | 'active'
    | 'disabled'
    | 'deleted';

export type ClientInstanceStatus =
    | 'active'
    | 'revoked'
    | 'retired';

export type ClientSessionStatus =
    | 'active'
    | 'disconnected'
    | 'expired';

export type ClientPresenceState =
    | 'online'
    | 'offline'
    | 'away'
    | 'busy';

export type ClientPlatform =
    | 'web'
    | 'ios'
    | 'android'
    | 'desktop'
    | 'server'
    | 'unknown';

export type ClientTransport =
    | 'ws'
    | 'http'
    | 'rtc'
    | 'unknown';

export type AuditStamp = Readonly<{
    atEpochMs: number;
    actor: MutationActor;
    reason: string | null;
    traceId: string | null;
    requestId: string | null;
}>;

export type ClientScope = Readonly<{
    applicationId: ApplicationId;
    workspaceId: WorkspaceId;
}>;

export type ClientPrincipalRef =
    & ClientScope
    & Readonly<{
        principalId: PrincipalId;
    }>;

export type ClientInstanceRef =
    & ClientPrincipalRef
    & Readonly<{
        clientInstanceId: ClientInstanceId;
    }>;

export type ClientSessionRef =
    & ClientInstanceRef
    & Readonly<{
        sessionId: SessionId;
    }>;

type ClientPrincipalBase =
    & ClientPrincipalRef
    & Readonly<{
        username: string;
        displayName: string | null;
        avatarUrl: string | null;
        authProvider: string | null;
        externalSubjectId: string | null;
        roles: readonly string[];
        metadata: ApiJsonObject;

        snapshotVersion: number;
        profileVersion: number;
        presenceVersion: number;

        created: AuditStamp;
        updated: AuditStamp;
        lastSeenAtEpochMs: number | null;
    }>;

export type ClientPrincipal =
    & ClientPrincipalBase
    & (
        | Readonly<{
            status: 'active';
            disabled: null;
            deleted: null;
        }>
        | Readonly<{
            status: 'disabled';
            disabled: AuditStamp;
            deleted: null;
        }>
        | Readonly<{
            status: 'deleted';
            disabled: AuditStamp | null;
            deleted: AuditStamp;
        }>
    );

type ClientInstanceBase =
    & ClientInstanceRef
    & Readonly<{
        platform: ClientPlatform;
        deviceLabel: string | null;
        appVersion: string | null;
        userAgent: string | null;
        capabilities: readonly string[];

        registered: AuditStamp;
        updated: AuditStamp;
    }>;

export type ClientInstance =
    & ClientInstanceBase
    & (
        | Readonly<{ status: 'active'; revoked: null; }>
        | Readonly<{ status: 'revoked' | 'retired'; revoked: AuditStamp; }>
    );

type ClientSessionBase =
    & ClientSessionRef
    & Readonly<{
        generationId: string;
        generationVersion: number;
        presenceState: ClientPresenceState;
        transport: ClientTransport;
        connectionId: string | null;

        authenticatedAtEpochMs: number;
        connectedAtEpochMs: number;
        lastHeartbeatAtEpochMs: number;
        expiresAtEpochMs: number;
    }>;

export type ClientSession =
    & ClientSessionBase
    & (
        | Readonly<{
            status: 'active';
            disconnectedAtEpochMs: null;
            disconnectReason: null;
        }>
        | Readonly<{
            status: 'disconnected' | 'expired';
            disconnectedAtEpochMs: number;
            disconnectReason: string;
        }>
    );

export type ClientPresenceSnapshot =
    & ClientPrincipalRef
    & Readonly<{
        presenceVersion: number;
        isOnline: boolean;
        presenceState: ClientPresenceState;
        activeSessions: readonly ClientSession[];
        lastSeenAtEpochMs: number | null;
    }>;

export type ClientSnapshot = Readonly<{
    stateRevision: number;
    principal: ClientPrincipal;
    instances: readonly ClientInstance[];
    activeSessions: readonly ClientSession[];

    isOnline: boolean;
    activeSessionCount: number;
    lastSeenAtEpochMs: number | null;
}>;

export type ClientEventType =
    | 'principal-created'
    | 'principal-updated'
    | 'principal-disabled'
    | 'principal-deleted'
    | 'instance-registered'
    | 'instance-updated'
    | 'instance-revoked'
    | 'session-authenticated'
    | 'session-connected'
    | 'session-heartbeat'
    | 'session-disconnected'
    | 'session-expired';

export type ClientEvent =
    & ClientPrincipalRef
    & Readonly<{
        eventId: string;
        eventType: ClientEventType;
        snapshotVersion: number;
        clientInstanceId: ClientInstanceId | null;
        sessionId: SessionId | null;
        occurredAtEpochMs: number;
        actor: MutationActor;
        reason: string | null;
        traceId: string | null;
        requestId: string | null;
        payload: ApiJsonObject;
    }>;

/** What a co-member of a principal's groups learns about that principal; never device, session, audit or tracing data. */
export interface ClientCoMemberView extends ClientPrincipalRef {
    readonly stateRevision: number;
    readonly username: string;
    readonly displayName: string | null;
    readonly isOnline: boolean;
    readonly lastSeenAtEpochMs: number | null;
}

const CLIENT_CO_MEMBER_VIEW_KEYS = [
    'applicationId',
    'workspaceId',
    'principalId',
    'stateRevision',
    'username',
    'displayName',
    'isOnline',
    'lastSeenAtEpochMs'
] as const;

export function toClientCoMemberView(snapshot: ClientSnapshot): ClientCoMemberView {
    return {
        applicationId: snapshot.principal.applicationId,
        workspaceId: snapshot.principal.workspaceId,
        principalId: snapshot.principal.principalId,
        stateRevision: snapshot.stateRevision,
        username: snapshot.principal.username,
        displayName: snapshot.principal.displayName,
        isOnline: snapshot.isOnline,
        lastSeenAtEpochMs: snapshot.lastSeenAtEpochMs
    };
}

export function decodeClientCoMemberView(value: unknown): ClientCoMemberView {
    const view = requireRecord(value, 'Client co-member view');
    requireExactKeys(view, CLIENT_CO_MEMBER_VIEW_KEYS, 'Client co-member view');
    requireString(view.applicationId, 'Client co-member view application');
    requireString(view.workspaceId, 'Client co-member view workspace');
    requireString(view.principalId, 'Client co-member view principal');
    requireEpoch(view.stateRevision, 'Client co-member view revision');
    requireString(view.username, 'Client co-member view username');
    const displayName = view.displayName;
    if (displayName !== null) {
        requireString(displayName, 'Client co-member view display name');
    }
    if (typeof view.isOnline !== 'boolean') {
        throw new TypeError('Client co-member view online state must be a boolean');
    }
    requireNullableEpoch(view.lastSeenAtEpochMs, 'Client co-member view last seen');
    return {
        applicationId: view.applicationId,
        workspaceId: view.workspaceId,
        principalId: view.principalId,
        stateRevision: view.stateRevision,
        username: view.username,
        displayName,
        isOnline: view.isOnline,
        lastSeenAtEpochMs: view.lastSeenAtEpochMs
    };
}
