import type { AuthSession } from '@shared/api/api-config.ts';

export type IssuedAuthSession =
    & AuthSession
    & Readonly<{
        issuedAtEpochMs: number;
        expiresAtEpochMs: number;
    }>;

export type IssuedWebSocketTicket = Readonly<{
    ticket: string;
    sessionId: string;
    clientId: string;
    issuedAtEpochMs: number;
    expiresAtEpochMs: number;
    /** The version of the connection generation that consumes this ticket; a later ticket holds a greater one. */
    generationVersion: number;
}>;

export type IssuedAgentSessionTicket =
    & Omit<IssuedWebSocketTicket, 'generationVersion'>
    & Readonly<{
        agentId: string;
    }>;
