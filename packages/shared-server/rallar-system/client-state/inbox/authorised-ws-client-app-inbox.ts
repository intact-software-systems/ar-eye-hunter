import { type IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import type { PersistedAuthSession } from '@shared-server/rallar-system/auth/persistence/persisted-auth-session.ts';
import { DEFAULT_STATE_APPLICATION_ID, DEFAULT_STATE_WORKSPACE_ID, type StateScope } from '@shared/api/state-types.ts';
import { type AppInboxEnqueue } from '../../app-inbox/app-inbox-contracts.ts';
import { AppInboxType } from '../../app-inbox/app-inbox-contracts.ts';
import { encodeAppInboxCommand } from '../../app-inbox/app-inbox-registration-codecs.ts';
import type { RegisterAuthorisedWsClientInput } from '../client-state-service-contracts.ts';
import { toClientMutationIssuedSessionAuthority } from '../mutation/client-mutation-authority.ts';
import type {
    ClientAuthorisedWsConnectAbandonAppInboxPayload,
    ClientAuthorisedWsSessionConnectAppInboxPayload,
    ClientAuthorisedWsSessionDisconnectAppInboxPayload,
    ClientAuthorisedWsTicketConnectAppInboxPayload
} from './app-client-inbox-contracts.ts';

export interface ToAuthorisedWsClientConnectionInput {
    readonly authSession: IssuedAuthSession | PersistedAuthSession;
    readonly generationId: string;
    readonly input?: RegisterAuthorisedWsClientInput;
}

export interface ToAuthorisedWsClientConnectEnqueueInput extends ToAuthorisedWsClientConnectionInput {
    readonly ticketDigest: string;
    /** The ticket's own issue time, as the route read it. */
    readonly ticketIssuedAtEpochMs: number;
    /** The enqueuing process, which holds the socket whichever server's worker runs the connect. */
    readonly holderId: string;
    /** The upgrade request's trace: it rides the admitted envelope, never the stored connect command. */
    readonly traceId: string;
}

export interface ToAuthorisedWsClientDisconnectEnqueueInput {
    readonly connection: ClientAuthorisedWsSessionConnectAppInboxPayload;
    readonly disconnectedAtEpochMs: number;
    readonly reason: string;
}

export function toAuthorisedWsClientConnectEnqueue(
    input: ToAuthorisedWsClientConnectEnqueueInput
): AppInboxEnqueue {
    const connection = toAuthorisedWsClientConnection(input);
    return {
        type: AppInboxType.CLIENT_AUTHORISED_WS_CONNECT,
        resourceId: toAuthorisedWsClientConnectResourceId(connection),
        contextId: toClientAppInboxContextId(connection.scope, connection.principalId),
        senderId: connection.authSession.clientId,
        authority: toClientMutationIssuedSessionAuthority(
            input.authSession,
            connection.scope,
            'connectAuthorisedWsSession'
        ),
        data: encodeAppInboxCommand(
            {
                connection,
                ticketDigest: input.ticketDigest,
                ticketIssuedAtEpochMs: input.ticketIssuedAtEpochMs,
                holderId: input.holderId
            } satisfies ClientAuthorisedWsTicketConnectAppInboxPayload,
            'Authorized WebSocket connect AppInbox command'
        )
    };
}

/**
 * One close command per generation and reason: a clean close and a survivor's close of a lost server's generation are
 * two entries, while every survivor's close of it is one, whichever server enqueues it.
 */
export function toAuthorisedWsClientDisconnectEnqueue(
    input: ToAuthorisedWsClientDisconnectEnqueueInput
): AppInboxEnqueue {
    const connection = input.connection;
    return {
        type: AppInboxType.CLIENT_AUTHORISED_WS_DISCONNECT,
        resourceId: [
            'authorised-ws-disconnect',
            connection.authSession.sessionId,
            connection.generationId,
            input.reason
        ]
            .map(encodeURIComponent)
            .join(':'),
        contextId: toClientAppInboxContextId(connection.scope, connection.principalId),
        senderId: connection.authSession.sessionId,
        authority: toClientMutationIssuedSessionAuthority(
            toIssuedAuthSession(connection.authSession),
            connection.scope,
            'disconnectAuthorisedWsSession'
        ),
        data: encodeAppInboxCommand(
            {
                connection,
                disconnectedAtEpochMs: input.disconnectedAtEpochMs,
                reason: input.reason
            } satisfies ClientAuthorisedWsSessionDisconnectAppInboxPayload,
            'Authorized WebSocket disconnect AppInbox command'
        )
    };
}

/** One abandon per connect; it shares the connect's context, so it is not claimed while that connect is still NEW. */
export function toAuthorisedWsClientConnectAbandonEnqueue(
    input: ClientAuthorisedWsConnectAbandonAppInboxPayload
): AppInboxEnqueue {
    const { connection } = input;
    const { sessionId } = connection.authSession;
    return {
        type: AppInboxType.CLIENT_AUTHORISED_WS_CONNECT_ABANDON,
        resourceId: ['authorised-ws-connect-abandon', sessionId, connection.generationId]
            .map(encodeURIComponent)
            .join(':'),
        contextId: toClientAppInboxContextId(connection.scope, connection.principalId),
        senderId: sessionId,
        authority: toClientMutationIssuedSessionAuthority(
            toIssuedAuthSession(connection.authSession),
            connection.scope,
            'disconnectAuthorisedWsSession'
        ),
        data: encodeAppInboxCommand(
            {
                connection,
                ticketDigest: input.ticketDigest,
                ticketIssuedAtEpochMs: input.ticketIssuedAtEpochMs,
                disconnectedAtEpochMs: input.disconnectedAtEpochMs,
                reason: input.reason
            } satisfies ClientAuthorisedWsConnectAbandonAppInboxPayload,
            'Authorized WebSocket connect abandon AppInbox command'
        )
    };
}

export function toAuthorisedWsClientScope(
    input: RegisterAuthorisedWsClientInput | undefined
): StateScope {
    return {
        applicationId: input?.applicationId ?? DEFAULT_STATE_APPLICATION_ID,
        workspaceId: input?.workspaceId ?? DEFAULT_STATE_WORKSPACE_ID
    };
}

export function toAuthorisedWsClientConnection(
    input: ToAuthorisedWsClientConnectionInput
): ClientAuthorisedWsSessionConnectAppInboxPayload {
    const scope = toAuthorisedWsClientScope(input.input);
    const authSession = input.authSession;
    const principalId = input.input?.principalId ?? authSession.clientId;
    return {
        authSession: {
            clientId: authSession.clientId,
            username: authSession.username,
            sessionId: authSession.sessionId,
            issuedAtEpochMs: authSession.issuedAtEpochMs,
            expiresAtEpochMs: authSession.expiresAtEpochMs
        },
        generationId: input.generationId,
        generationStartedAtEpochMs: input.input?.connectedAtEpochMs ?? authSession.issuedAtEpochMs,
        scope,
        principalId,
        clientInstanceId: input.input?.clientInstanceId ?? authSession.clientId,
        displayName: input.input?.displayName ?? authSession.username,
        userAgent: input.input?.userAgent ?? null,
        platform: input.input?.platform ?? 'web',
        capabilities: input.input?.capabilities ?? [],
        expiresAtEpochMs: input.input?.expiresAtEpochMs ?? authSession.expiresAtEpochMs
    };
}

function toAuthorisedWsClientConnectResourceId(
    connection: ClientAuthorisedWsSessionConnectAppInboxPayload
): string {
    return [
        'authorised-ws-connect',
        connection.scope.applicationId,
        connection.scope.workspaceId,
        connection.principalId,
        connection.clientInstanceId,
        connection.authSession.sessionId,
        connection.generationId
    ]
        .map(encodeURIComponent)
        .join(':');
}

/**
 * A principal's connects and disconnects share it, so a disconnect is not claimed while its own connect is still NEW;
 * it can run while that connect is reserved on another server or waits to retry.
 */
function toClientAppInboxContextId(scope: StateScope, principalId: string): string {
    return [scope.applicationId, scope.workspaceId, principalId].map(encodeURIComponent).join(':');
}

function toIssuedAuthSession(
    authSession: ClientAuthorisedWsSessionConnectAppInboxPayload['authSession']
): IssuedAuthSession {
    return {
        ...authSession,
        accessToken: ''
    };
}
