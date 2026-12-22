import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import type { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import type { PresentedWsTicket } from '@shared-server/rallar-system/auth/ws-ticket/auth-ws-ticket-consumption.ts';

type TestTicketSession = Readonly<{ clientId: string; sessionId: string; expiresAtEpochMs: number; }>;

interface AuthorisedWsTestTicket {
    readonly session: TestTicketSession;
    /** Absent when the session holds one ticket only. */
    readonly ticket?: string;
    /** The inbox row number of the ticket's issue request, which the connect takes as its generation's version. */
    readonly generationVersion: number;
}

/** Issues the WebSocket ticket an authorised connect consumes; the session must already be stored. */
export async function putAuthorisedWsTestTicket(
    sessions: Pick<AuthSessionRepository, 'putWebSocketTicket'>,
    { session, ticket = `${session.sessionId}-ws-ticket`, generationVersion }: AuthorisedWsTestTicket
): Promise<PresentedWsTicket> {
    const issuedAtEpochMs = Date.now() - 1;
    await sessions.putWebSocketTicket({
        ticket,
        sessionId: session.sessionId,
        clientId: session.clientId,
        issuedAtEpochMs,
        expiresAtEpochMs: Math.min(session.expiresAtEpochMs, Date.now() + 60_000),
        generationVersion
    });
    return { ticketDigest: await hashAuthSecret(ticket), ticketIssuedAtEpochMs: issuedAtEpochMs };
}
