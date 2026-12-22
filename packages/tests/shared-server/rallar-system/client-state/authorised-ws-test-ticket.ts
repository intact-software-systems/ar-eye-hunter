import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import type { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';

type TestTicketSession = Readonly<{ clientId: string; sessionId: string; expiresAtEpochMs: number; }>;

interface NumberedAuthorisedWsTestTicket {
    readonly session: TestTicketSession;
    readonly ticket: string;
    /** The inbox row number of the ticket's issue request, which the connect takes as its generation's version. */
    readonly generationVersion: number;
}

/**
 * Test tickets are numbered far above any row a test's own inbox numbers, each above the one before: a ticket put
 * later is a ticket issued later.
 */
let lastTestTicketGenerationVersion = 1_000_000;

/** Issues the WebSocket ticket an authorised connect consumes; the session must already be stored. */
export async function putAuthorisedWsTestTicket(
    sessions: Pick<AuthSessionRepository, 'putWebSocketTicket'>,
    session: TestTicketSession,
    ticket: string = `${session.sessionId}-ws-ticket`
): Promise<string> {
    lastTestTicketGenerationVersion += 1;
    return await putNumberedAuthorisedWsTestTicket(sessions, {
        session,
        ticket,
        generationVersion: lastTestTicketGenerationVersion
    });
}

/** The same ticket as issued by the inbox row a test names, for a test that orders connections itself. */
export async function putNumberedAuthorisedWsTestTicket(
    sessions: Pick<AuthSessionRepository, 'putWebSocketTicket'>,
    input: NumberedAuthorisedWsTestTicket
): Promise<string> {
    await sessions.putWebSocketTicket({
        ticket: input.ticket,
        sessionId: input.session.sessionId,
        clientId: input.session.clientId,
        issuedAtEpochMs: Date.now() - 1,
        expiresAtEpochMs: Math.min(input.session.expiresAtEpochMs, Date.now() + 60_000),
        generationVersion: input.generationVersion
    });
    return await hashAuthSecret(input.ticket);
}
