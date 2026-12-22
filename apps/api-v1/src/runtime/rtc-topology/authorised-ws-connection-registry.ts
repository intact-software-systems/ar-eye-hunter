import { type ClientAuthorisedWsSessionConnectAppInboxPayload } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-contracts.ts';
import type { CachedClientStateService } from '@shared-server/rallar-system/client-state/snapshot/cached-client-state-service.ts';
import type { RallarWsLifecycleCloseInput } from '@shared-server/rallar-system/websocket/ws-lifecycle-service.ts';
import type { ClientPrincipalRef, ClientSnapshot } from '@shared/api/client-types.ts';
import type { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

interface AuthorisedWsClientDisconnectInput {
    readonly connection: ClientAuthorisedWsSessionConnectAppInboxPayload;
    readonly disconnectedAtEpochMs: number;
    readonly reason: string;
}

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

/**
 * Whether a socket here is its session's current connection: the generation the session entry of its principal's
 * client snapshot names, which the authorised connect writes cluster-wide before every upgrade (D269, D284).
 */
export async function readAuthorisedWsConnectionCurrentness(
    connection: ConnectionContext,
    readClientSnapshot: (ref: ClientPrincipalRef) => Promise<ClientSnapshot | undefined>
): Promise<boolean> {
    const facts = readAuthorisedWsConnectionEligibility(connection);
    if (!facts) {
        return false;
    }
    const snapshot = await readClientSnapshot({
        applicationId: facts.scope.applicationId,
        workspaceId: facts.scope.workspaceId,
        principalId: facts.principalId
    });
    return snapshot?.activeSessions.some((session) =>
        session.sessionId === connection.id && session.generationId === connection.generationId
    ) === true;
}

/**
 * Currentness over the uncached client read. A socket here skips its cluster notice when current, and this process's
 * cached snapshot can still name the generation of a session that has reconnected to another process since.
 */
export function createCurrentAuthorisedWsConnectionReader(
    clientStates: Pick<CachedClientStateService, 'readCurrentSnapshot'>
): (connection: ConnectionContext) => Promise<boolean> {
    return async (connection) =>
        await readAuthorisedWsConnectionCurrentness(connection, (ref) => clientStates.readCurrentSnapshot(ref));
}

export function toAuthorisedWsClientDisconnectInput(
    input: RallarWsLifecycleCloseInput
): AuthorisedWsClientDisconnectInput {
    return {
        connection: readAuthorisedWsConnection(input),
        disconnectedAtEpochMs: input.disconnectedAtEpochMs,
        reason: input.reason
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
