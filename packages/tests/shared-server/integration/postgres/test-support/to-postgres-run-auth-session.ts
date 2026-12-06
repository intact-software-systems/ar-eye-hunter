import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';

/** A principal's auth session in one run: its id carries the run id; issued a second before `atEpochMs`, live an hour. */
export function toPostgresRunAuthSession(principalId: string, runId: string, atEpochMs: number): IssuedAuthSession {
    return {
        clientId: principalId,
        username: principalId,
        sessionId: `${principalId}-${runId}`,
        accessToken: `${principalId}-${runId}-token`,
        issuedAtEpochMs: atEpochMs - 1_000,
        expiresAtEpochMs: atEpochMs + 60 * 60 * 1_000
    };
}
