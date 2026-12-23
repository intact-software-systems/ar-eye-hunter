import { type ClientAuthorisedWsSessionConnectAppInboxPayload } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-contracts.ts';
import type { RallarWsLifecycleCloseInput } from '@shared-server/rallar-system/websocket/ws-lifecycle-service.ts';
import type { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

/** What this process keeps of a socket it registered. */
export interface AuthorisedWsConnectionRecord {
    readonly connection: ClientAuthorisedWsSessionConnectAppInboxPayload;
    /**
     * The generation's version as its committed connect's durable result gave it: the same number on every API
     * process, greater for a newer connection of the session.
     */
    readonly generationVersion: number;
}

const AUTHORISED_CONNECTIONS = new Map<string, AuthorisedWsConnectionRecord>();

export interface AuthorisedWsConnectionEligibility {
    readonly scope: ClientAuthorisedWsSessionConnectAppInboxPayload['scope'];
    readonly principalId: string;
    readonly expiresAtEpochMs: number;
}

export function rememberAuthorisedWsConnection(
    sessionId: string,
    generationId: string,
    record: AuthorisedWsConnectionRecord
): void {
    AUTHORISED_CONNECTIONS.set(toAuthorisedConnectionKey(sessionId, generationId), record);
}

/** The generation version of a socket registered here, or undefined when this process registered no such socket. */
export function readAuthorisedWsConnectionGenerationVersion(connection: ConnectionContext): number | undefined {
    return readRegisteredConnection(connection)?.generationVersion;
}

function readRegisteredConnection(connection: ConnectionContext): AuthorisedWsConnectionRecord | undefined {
    const record = AUTHORISED_CONNECTIONS.get(toAuthorisedConnectionKey(connection.id, connection.generationId));
    return record?.connection.generationStartedAtEpochMs === connection.generationStartedAtEpochMs ? record : undefined;
}

/** Takes back the record of a socket whose upgrade failed; no close will release it. */
export function forgetAuthorisedWsConnection(sessionId: string, generationId: string): void {
    AUTHORISED_CONNECTIONS.delete(toAuthorisedConnectionKey(sessionId, generationId));
}

export function readAuthorisedWsConnectionIdentity(
    connection: ConnectionContext
): Readonly<{ principalId: string; }> | undefined {
    const authorised = readRegisteredConnection(connection)?.connection;
    return authorised ? { principalId: authorised.principalId } : undefined;
}

export function readAuthorisedWsConnectionEligibility(
    connection: ConnectionContext
): AuthorisedWsConnectionEligibility | undefined {
    const authorised = readRegisteredConnection(connection)?.connection;
    if (!authorised || authorised.generationId !== connection.generationId) {
        return undefined;
    }
    return {
        scope: authorised.scope,
        principalId: authorised.principalId,
        expiresAtEpochMs: authorised.expiresAtEpochMs
    };
}

export function releaseAuthorisedWsCloseFacts(
    input: RallarWsLifecycleCloseInput
): void {
    const key = toAuthorisedConnectionKey(input.sessionId, input.generationId);
    const record = AUTHORISED_CONNECTIONS.get(key);
    if (record?.connection.generationStartedAtEpochMs === input.generationStartedAtEpochMs) {
        AUTHORISED_CONNECTIONS.delete(key);
    }
}

export function hasAuthorisedWsCloseFacts(
    input: RallarWsLifecycleCloseInput
): boolean {
    const record = AUTHORISED_CONNECTIONS.get(
        toAuthorisedConnectionKey(input.sessionId, input.generationId)
    );
    return record?.connection.generationStartedAtEpochMs === input.generationStartedAtEpochMs;
}

export function readAuthorisedWsConnection(
    input: RallarWsLifecycleCloseInput
): ClientAuthorisedWsSessionConnectAppInboxPayload {
    const key = toAuthorisedConnectionKey(input.sessionId, input.generationId);
    const record = AUTHORISED_CONNECTIONS.get(key);
    if (record?.connection.generationStartedAtEpochMs !== input.generationStartedAtEpochMs) {
        throw new Error('Trusted authorised WebSocket connection facts are unavailable');
    }
    return record.connection;
}

function toAuthorisedConnectionKey(sessionId: string, generationId: string): string {
    return [sessionId, generationId].map(encodeURIComponent).join(':');
}
