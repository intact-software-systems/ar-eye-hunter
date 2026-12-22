import type { ClientStateWritten } from '../client-state-service-contracts.ts';

/** The connection an authorised WebSocket connect opened: one generation of one session. */
export interface AuthorisedWsConnectGeneration {
    readonly sessionId: string;
    readonly generationId: string;
}

/**
 * The generation version the connect's durable result gives this connection: the version of the active session row
 * that names this connection's generation. Undefined when the result does not name the generation active, which is a
 * connect a newer connection of the same session has already superseded.
 */
export function resolveAuthorisedWsConnectGenerationVersion(
    written: ClientStateWritten,
    connection: AuthorisedWsConnectGeneration
): number | undefined {
    return written.result.snapshot.activeSessions.find((session) =>
        session.sessionId === connection.sessionId && session.generationId === connection.generationId
    )?.generationVersion;
}
