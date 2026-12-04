import type { ClientPrincipalRef, ClientSnapshot } from './client-types.ts';
import {
    requireEpoch,
    requireExactKeys,
    requireNullableEpoch,
    requireRecord,
    requireString
} from './exact-object-decoding.ts';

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
