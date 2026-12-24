import type { ALOutboundAdmittedConnection } from '@shared/alm/outbound/admission/admitted-connections/al-outbound-admitted-connections.ts';
import type { ClientSession } from '@shared/api/client-types.ts';

/** The client session facts that name its connection. */
export type ClientSessionConnectionFacts = Pick<
    ClientSession,
    'sessionId' | 'generationId' | 'generationVersion' | 'transport' | 'connectionId'
>;

/**
 * The connection each WebSocket session is on, as its client row names it. An authorised WebSocket connect stores its
 * generation as the connection too. An HTTP caller can state any generation and transport: a row it left without that
 * match names no socket, and naming it would refuse the session's open one.
 */
export function toClientSessionAdmittedConnections(
    sessions: readonly ClientSessionConnectionFacts[]
): Readonly<Record<string, ALOutboundAdmittedConnection>> {
    return Object.fromEntries(
        sessions
            .filter((session) => session.transport === 'ws' && session.connectionId === session.generationId)
            .map(({ sessionId, generationId, generationVersion }) => [sessionId, { generationId, generationVersion }])
    );
}
