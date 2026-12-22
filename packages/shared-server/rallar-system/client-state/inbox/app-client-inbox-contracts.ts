import { type IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import type {
    ConnectClientSessionRequest,
    DisconnectClientSessionRequest,
    HeartbeatClientSessionRequest,
    StateScope,
    UpsertClientInstanceRequest,
    UpsertClientPrincipalRequest
} from '@shared/api/state-types.ts';
import { AppInboxType } from '../../app-inbox/app-inbox-contracts.ts';
import type { PresentedWsTicket } from '../../auth/ws-ticket/auth-ws-ticket-consumption.ts';
import type { RegisterAuthorisedWsClientInput } from '../client-state-service-contracts.ts';

export type ClientPrincipalUpsertAppInboxPayload = Readonly<{
    scope: StateScope;
    principalId: string;
    request: UpsertClientPrincipalRequest;
}>;

export type ClientInstanceUpsertAppInboxPayload = Readonly<{
    scope: StateScope;
    principalId: string;
    clientInstanceId: string;
    request: UpsertClientInstanceRequest;
}>;

export type ClientSessionConnectAppInboxPayload = Readonly<{
    scope: StateScope;
    principalId: string;
    clientInstanceId: string;
    sessionId: string;
    request: ConnectClientSessionRequest;
}>;

export type ClientSessionHeartbeatAppInboxPayload = Readonly<{
    scope: StateScope;
    principalId: string;
    clientInstanceId: string;
    sessionId: string;
    request: HeartbeatClientSessionRequest;
}>;

export type ClientSessionDisconnectAppInboxPayload = Readonly<{
    scope: StateScope;
    principalId: string;
    clientInstanceId: string;
    sessionId: string;
    request: DisconnectClientSessionRequest;
}>;

export type ClientAuthorisedWsSessionConnectAppInboxPayload = Readonly<{
    authSession: Omit<IssuedAuthSession, 'accessToken'>;
    generationId: string;
    generationStartedAtEpochMs: number;
    scope: StateScope;
    principalId: string;
    clientInstanceId: string;
    displayName: string;
    userAgent: string | null;
    platform: NonNullable<RegisterAuthorisedWsClientInput['platform']>;
    capabilities: readonly string[];
    expiresAtEpochMs: number;
}>;

/**
 * The connect consumes the upgrade's WebSocket ticket in its own transaction (D269), and names the process that
 * enqueued it as the holder of its socket generation, since any server's worker may run it.
 */
export type ClientAuthorisedWsTicketConnectAppInboxPayload = Readonly<{
    connection: ClientAuthorisedWsSessionConnectAppInboxPayload;
    ticketDigest: string;
    /** The issue time of the ticket the route read, which a ticket issued again under the same digest does not have. */
    ticketIssuedAtEpochMs: number;
    holderId: string;
}>;

export type ClientAuthorisedWsSessionDisconnectAppInboxPayload = Readonly<{
    connection: ClientAuthorisedWsSessionConnectAppInboxPayload;
    disconnectedAtEpochMs: number;
    reason: string;
}>;

/**
 * Ends the connect the upgrade route enqueued and never saw an outcome of. It names the connect's ticket, which is what
 * an uncommitted connect still needs, so the abandon can end a generation that has no session row yet.
 */
export type ClientAuthorisedWsConnectAbandonAppInboxPayload =
    & ClientAuthorisedWsSessionDisconnectAppInboxPayload
    & PresentedWsTicket;

export const CLIENT_STATE_INBOX_REGISTRATION_TYPES = [
    AppInboxType.CLIENT_PRINCIPAL_UPSERT,
    AppInboxType.CLIENT_INSTANCE_UPSERT,
    AppInboxType.CLIENT_SESSION_CONNECT,
    AppInboxType.CLIENT_SESSION_HEARTBEAT,
    AppInboxType.CLIENT_SESSION_DISCONNECT,
    AppInboxType.CLIENT_AUTHORISED_WS_CONNECT,
    AppInboxType.CLIENT_AUTHORISED_WS_DISCONNECT,
    AppInboxType.CLIENT_AUTHORISED_WS_CONNECT_ABANDON,
    AppInboxType.CLIENT_EXPIRED_SESSIONS
] as const;
