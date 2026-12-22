import type { ClientSessionRef } from '@shared/api/client-types.ts';
import { resourceInboxRetryExpiryAtEpochMs } from '@shared/queuebox/ResourceInboxRetryPolicy.ts';
import type { WsConnectionClosed, WsConnectionOpened } from '../connection-close-guard/ws-connection-close-guard.ts';
import type {
    ClientAuthorisedWsSessionConnectAppInboxPayload,
    ClientAuthorisedWsSessionDisconnectAppInboxPayload
} from './app-client-inbox-contracts.ts';

export function toAuthorisedWsClientSessionRef(
    connection: ClientAuthorisedWsSessionConnectAppInboxPayload
): ClientSessionRef {
    return {
        ...connection.scope,
        principalId: connection.principalId,
        clientInstanceId: connection.clientInstanceId,
        sessionId: connection.authSession.sessionId
    };
}

/** The connect's guard outlives every retry of its command and the auth session it opened with. */
export function toWsConnectionOpened(
    connection: ClientAuthorisedWsSessionConnectAppInboxPayload,
    generationVersion: number
): WsConnectionOpened {
    return {
        session: toAuthorisedWsClientSessionRef(connection),
        generationId: connection.generationId,
        generationVersion,
        expireAtEpochMs: resourceInboxRetryExpiryAtEpochMs(
            connection.generationStartedAtEpochMs,
            connection.expiresAtEpochMs
        )
    };
}

export function toWsConnectionClosed(input: ClientAuthorisedWsSessionDisconnectAppInboxPayload): WsConnectionClosed {
    const { connection, generationVersion, disconnectedAtEpochMs, reason } = input;
    return {
        session: toAuthorisedWsClientSessionRef(connection),
        generationId: connection.generationId,
        generationVersion,
        disconnectedAtEpochMs,
        reason,
        expireAtEpochMs: resourceInboxRetryExpiryAtEpochMs(
            disconnectedAtEpochMs,
            Math.max(disconnectedAtEpochMs, connection.expiresAtEpochMs)
        )
    };
}
