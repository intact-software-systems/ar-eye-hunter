import type { AuthSession } from '@shared/api/api-config.ts';

export type IssuedAuthSession =
    & AuthSession
    & Readonly<{
        issuedAtEpochMs: number;
        expiresAtEpochMs: number;
    }>;

/** The fields a WebSocket ticket and an agent session ticket are both issued with. */
interface IssuedAuthTicket {
    readonly ticket: string;
    readonly sessionId: string;
    readonly clientId: string;
    readonly issuedAtEpochMs: number;
    readonly expiresAtEpochMs: number;
}

export interface IssuedWebSocketTicket extends IssuedAuthTicket {
    /** The version of the connection generation that consumes this ticket; a later ticket holds a greater one. */
    readonly generationVersion: number;
}

export interface IssuedAgentSessionTicket extends IssuedAuthTicket {
    readonly agentId: string;
}
