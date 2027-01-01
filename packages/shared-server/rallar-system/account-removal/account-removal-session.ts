import { toTerminalAppInboxFailure, type AppInboxFailure } from '../app-inbox/app-inbox-failure.ts';
import type { AuthSessionPersistence } from '../auth/persistence/auth-session-persistence.ts';
import type { IssuedAuthSession } from '../auth/persistence/auth-session-types.ts';
import type { PersistedAuthSession } from '../auth/persistence/persisted-auth-session.ts';
import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';
import type { AccountClosed } from './account-removal-command.ts';

/** Long enough for one removal and its retries; the last page deletes the row, and after the hour it takes a new request. */
const REMOVAL_SESSION_LIFETIME_MS = 60 * 60_000;
const REMOVAL_SESSION_ID_PREFIX = 'account-removal-';
export const LOST_REMOVAL_SESSION_MESSAGE =
    'Another removal of this account took over, or this one took too long. Send the removal again.';

export interface RemovalSessionReader {
    readonly sessions: Pick<AuthSessionPersistence, 'findSessionBySessionIdEntry'>;
    readonly nowEpochMs: () => number;
}

/**
 * The session under which existing room, party and search commands let the closed account leave. It is stored by its
 * session id only, no access token exists for it, and no answer names it, so nobody can sign in or connect with it.
 * An account has one at a time: whoever closes it again takes the removal over, and the older removal stops.
 */
export function toAccountRemovalSession(account: AccountClosed, requestId: string): PersistedAuthSession {
    const identity = computeSha256CanonicalJson({
        clientId: account.clientId,
        requestId,
        closedAtEpochMs: account.closedAtEpochMs
    });
    return {
        clientId: account.clientId,
        username: account.username,
        sessionId: `${REMOVAL_SESSION_ID_PREFIX}${identity}`,
        accessTokenDigest: `no-access-token-${identity}`,
        issuedAtEpochMs: account.closedAtEpochMs,
        expiresAtEpochMs: account.closedAtEpochMs + REMOVAL_SESSION_LIFETIME_MS
    };
}

export function isAccountRemovalSession({ sessionId }: PersistedAuthSession): boolean {
    return sessionId.startsWith(REMOVAL_SESSION_ID_PREFIX);
}

/** A refusal means something about a room or a party only while this session is live; after that it means nothing. */
export async function readLostRemovalSession(
    { sessions, nowEpochMs }: RemovalSessionReader,
    session: PersistedAuthSession
): Promise<AppInboxFailure | null> {
    const stored = await sessions.findSessionBySessionIdEntry(session.sessionId);
    return stored !== undefined && stored.value.expiresAtEpochMs > nowEpochMs() ? null : toTerminalAppInboxFailure({
        code: 'account-removal-session-lost',
        status: 409,
        message: LOST_REMOVAL_SESSION_MESSAGE
    });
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
