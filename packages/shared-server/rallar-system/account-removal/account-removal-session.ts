import type { IssuedAuthSession } from '../auth/persistence/auth-session-types.ts';
import type { PersistedAuthSession } from '../auth/persistence/persisted-auth-session.ts';
import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';
import type { AccountClosed } from './account-removal-command.ts';

/** Long enough for one removal and its retries; the last page deletes the row. */
const REMOVAL_SESSION_LIFETIME_MS = 60 * 60_000;

/**
 * The session under which existing room and party commands let the closed account leave. It is stored by its session id
 * only, no access token exists for it, and no answer names it, so nobody can sign in or connect with it.
 */
export function toAccountRemovalSession(account: AccountClosed, requestId: string): PersistedAuthSession {
    const identity = computeSha256CanonicalJson({ clientId: account.clientId, requestId });
    return {
        clientId: account.clientId,
        username: account.username,
        sessionId: `account-removal-${identity}`,
        accessTokenDigest: `no-access-token-${identity}`,
        issuedAtEpochMs: account.closedAtEpochMs,
        expiresAtEpochMs: account.closedAtEpochMs + REMOVAL_SESSION_LIFETIME_MS
    };
}

export function toAccountRemovalAuthority(session: PersistedAuthSession): IssuedAuthSession {
    return {
        clientId: session.clientId,
        username: session.username,
        sessionId: session.sessionId,
        accessToken: '',
        issuedAtEpochMs: session.issuedAtEpochMs,
        expiresAtEpochMs: session.expiresAtEpochMs
    };
}
