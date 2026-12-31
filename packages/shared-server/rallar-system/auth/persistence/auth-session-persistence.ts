import {
    RuntimeStateJsonStore,
    type RuntimeStateEntryRead,
    type RuntimeStateEntryValue
} from '../../../runtime-state/runtime-state-json-store.ts';
import type {
    RuntimeStateConditionalDeleteResult,
    RuntimeStateConditionalWriteResult,
    RuntimeStateRepositoryLike
} from '../../../runtime-state/runtime-state-repository.ts';
import type { JsonWireValue } from '../../protocol/json-wire-identity.ts';
import { hashAuthSecret } from '../credentials/hash-auth-secret.ts';
import type { IssuedAuthSession } from './auth-session-types.ts';
import {
    AUTH_SESSIONS_BY_SESSION_NAMESPACE,
    AUTH_SESSIONS_BY_TOKEN_NAMESPACE,
    authClientIdKey,
    authSessionKey,
    authTokenDigestKey
} from './auth-storage-keys.ts';
import {
    AUTH_ACCOUNT_SESSION_FENCES_NAMESPACE,
    decodePersistedAccountSessionFence,
    type PersistedAccountSessionFence
} from './persisted-account-session-fence.ts';
import { decodePersistedAuthSession, type PersistedAuthSession } from './persisted-auth-session.ts';

const ACCOUNT_SESSION_SCAN_PAGE_SIZE = 500;

export class AuthSessionPersistence extends RuntimeStateJsonStore {
    readonly #refusedClientIds: ReadonlySet<string>;

    /** A stored session of a refused client reads as absent, so nothing that asks for a session accepts it. */
    constructor(repository: RuntimeStateRepositoryLike, refusedClientIds: readonly string[] = []) {
        super(repository);
        this.#refusedClientIds = new Set(refusedClientIds);
    }

    async putSession(session: IssuedAuthSession): Promise<void> {
        const persisted = await toPersistedAuthSession(session);
        await this.putValue(
            {
                namespace: AUTH_SESSIONS_BY_TOKEN_NAMESPACE,
                key: authTokenDigestKey(persisted.accessTokenDigest),
                value: persisted,
                expireAtTimestamp: session.expiresAtEpochMs
            }
        );
        await this.putValue(
            {
                namespace: AUTH_SESSIONS_BY_SESSION_NAMESPACE,
                key: authSessionKey(session.sessionId),
                value: persisted,
                expireAtTimestamp: session.expiresAtEpochMs
            }
        );
    }

    async insertSessionByToken(
        session: IssuedAuthSession
    ): Promise<RuntimeStateConditionalWriteResult> {
        return await this.insertSessionByTokenDigest(await toPersistedAuthSession(session));
    }

    async insertSessionByTokenDigest(
        session: PersistedAuthSession,
        expectedRevision: number | null = null
    ): Promise<RuntimeStateConditionalWriteResult> {
        const persisted = decodePersistedAuthSession(session);
        if (persisted.guestRoom) {
            throw new TypeError('Guest transport cannot appear in the account token index.');
        }
        return expectedRevision === null
            ? await this.putValueIfAbsent(
                {
                    namespace: AUTH_SESSIONS_BY_TOKEN_NAMESPACE,
                    key: authTokenDigestKey(persisted.accessTokenDigest),
                    value: persisted,
                    expireAtTimestamp: persisted.expiresAtEpochMs
                }
            )
            : await this.putValueIfRevision(
                {
                    namespace: AUTH_SESSIONS_BY_TOKEN_NAMESPACE,
                    key: authTokenDigestKey(persisted.accessTokenDigest),
                    value: persisted,
                    expireAtTimestamp: persisted.expiresAtEpochMs,
                    expectedRevision
                }
            );
    }

    async insertSessionBySessionId(
        session: PersistedAuthSession,
        expectedRevision: number | null = null
    ): Promise<RuntimeStateConditionalWriteResult> {
        const persisted = decodePersistedAuthSession(session);
        return expectedRevision === null
            ? await this.putValueIfAbsent(
                {
                    namespace: AUTH_SESSIONS_BY_SESSION_NAMESPACE,
                    key: authSessionKey(persisted.sessionId),
                    value: persisted,
                    expireAtTimestamp: persisted.expiresAtEpochMs
                }
            )
            : await this.putValueIfRevision(
                {
                    namespace: AUTH_SESSIONS_BY_SESSION_NAMESPACE,
                    key: authSessionKey(persisted.sessionId),
                    value: persisted,
                    expireAtTimestamp: persisted.expiresAtEpochMs,
                    expectedRevision
                }
            );
    }

    async findByAccessToken(accessToken: string): Promise<IssuedAuthSession | undefined> {
        const persisted = await this.findSessionByAccessTokenDigestEntry(await hashAuthSecret(accessToken));
        return persisted ? toIssuedAuthSession(persisted.value, accessToken) : undefined;
    }

    async findBySessionId(sessionId: string): Promise<PersistedAuthSession | undefined> {
        return (await this.findSessionBySessionIdEntry(sessionId))?.value;
    }

    async findSessionByAccessTokenEntry(
        accessToken: string
    ): Promise<RuntimeStateEntryValue<PersistedAuthSession> | undefined> {
        return await this.findSessionByAccessTokenDigestEntry(await hashAuthSecret(accessToken));
    }

    async findSessionByAccessTokenDigestEntry(
        accessTokenDigest: string
    ): Promise<RuntimeStateEntryValue<PersistedAuthSession> | undefined> {
        return (await this.readSessionByAccessTokenDigestEntry(accessTokenDigest)).value;
    }

    async readSessionByAccessTokenDigestEntry(
        accessTokenDigest: string
    ): Promise<RuntimeStateEntryRead<PersistedAuthSession>> {
        const read = await this.getJsonEntryRead(
            AUTH_SESSIONS_BY_TOKEN_NAMESPACE,
            authTokenDigestKey(accessTokenDigest)
        );
        if (!read.value) {
            return { value: undefined, expiredEntry: read.expiredEntry };
        }
        const value = decodePersistedAuthSession(read.value.value);
        if (value.guestRoom) {
            throw new TypeError('Guest transport cannot appear in the account token index.');
        }
        if (value.accessTokenDigest !== accessTokenDigest) {
            throw new TypeError('Persisted auth session token digest identity differs');
        }
        return this.#toAcceptedRead({ entry: read.value.entry, value });
    }

    async findSessionBySessionIdEntry(
        sessionId: string
    ): Promise<RuntimeStateEntryValue<PersistedAuthSession> | undefined> {
        return (await this.readSessionBySessionIdEntry(sessionId)).value;
    }

    async readSessionBySessionIdEntry(
        sessionId: string
    ): Promise<RuntimeStateEntryRead<PersistedAuthSession>> {
        const read = await this.getJsonEntryRead(
            AUTH_SESSIONS_BY_SESSION_NAMESPACE,
            authSessionKey(sessionId)
        );
        return read.value
            ? this.#toAcceptedRead(decodeAuthSessionBySessionIdEntry(sessionId, read.value))
            : { value: undefined, expiredEntry: read.expiredEntry };
    }

    async findAccountSessionFenceEntry(
        clientId: string
    ): Promise<RuntimeStateEntryValue<PersistedAccountSessionFence> | undefined> {
        const stored = await this.getJsonEntryValue(AUTH_ACCOUNT_SESSION_FENCES_NAMESPACE, authClientIdKey(clientId));
        return stored && { entry: stored.entry, value: decodePersistedAccountSessionFence(clientId, stored.value) };
    }

    /** Reads every stored session, because no index leads from an account to its sessions, so the caller is an administrator or a rate-limited request. */
    async listSessionEntriesForClient(
        clientId: string
    ): Promise<readonly RuntimeStateEntryValue<PersistedAuthSession>[]> {
        const sessions: RuntimeStateEntryValue<PersistedAuthSession>[] = [];
        const everySessionKeyPrefix = authSessionKey('');
        let afterKey: string | undefined;
        while (true) {
            const page = await this.listEntriesPage(AUTH_SESSIONS_BY_SESSION_NAMESPACE, everySessionKeyPrefix, {
                afterKey,
                limit: ACCOUNT_SESSION_SCAN_PAGE_SIZE
            });
            for (const stored of await this.toLiveJsonEntryValues(AUTH_SESSIONS_BY_SESSION_NAMESPACE, page)) {
                const value = decodePersistedAuthSession(stored.value);
                if (value.clientId === clientId) {
                    sessions.push({ entry: stored.entry, value });
                }
            }
            if (page.length < ACCOUNT_SESSION_SCAN_PAGE_SIZE) {
                return sessions;
            }
            afterKey = page.at(-1)?.key;
        }
    }

    #toAcceptedRead(stored: RuntimeStateEntryValue<PersistedAuthSession>): RuntimeStateEntryRead<PersistedAuthSession> {
        return {
            value: this.#refusedClientIds.has(stored.value.clientId) ? undefined : stored,
            expiredEntry: undefined
        };
    }

    async deleteSession(session: IssuedAuthSession): Promise<void> {
        const accessTokenDigest = await hashAuthSecret(session.accessToken);
        await this.deleteValue(AUTH_SESSIONS_BY_TOKEN_NAMESPACE, authTokenDigestKey(accessTokenDigest));
        await this.deleteValue(AUTH_SESSIONS_BY_SESSION_NAMESPACE, authSessionKey(session.sessionId));
    }

    async deleteSessionBySessionIdIfRevision(
        sessionId: string,
        expectedRevision: number
    ): Promise<RuntimeStateConditionalDeleteResult> {
        return await this.deleteValueIfRevision(
            AUTH_SESSIONS_BY_SESSION_NAMESPACE,
            authSessionKey(sessionId),
            expectedRevision
        );
    }

    async deleteSessionByAccessTokenDigestIfRevision(
        accessTokenDigest: string,
        expectedRevision: number
    ): Promise<RuntimeStateConditionalDeleteResult> {
        return await this.deleteValueIfRevision(
            AUTH_SESSIONS_BY_TOKEN_NAMESPACE,
            authTokenDigestKey(accessTokenDigest),
            expectedRevision
        );
    }

    async deleteSessionTokenStorageKeyIfRevision(
        storageKey: string,
        expectedRevision: number
    ): Promise<RuntimeStateConditionalDeleteResult> {
        return await this.deleteValueIfRevision(
            AUTH_SESSIONS_BY_TOKEN_NAMESPACE,
            storageKey,
            expectedRevision
        );
    }
}

/** A live row of the by-session namespace, decoded and held to the session id it was read for. */
export function decodeAuthSessionBySessionIdEntry(
    sessionId: string,
    stored: RuntimeStateEntryValue<JsonWireValue>
): RuntimeStateEntryValue<PersistedAuthSession> {
    const value = decodePersistedAuthSession(stored.value);
    if (value.sessionId !== sessionId) {
        throw new TypeError('Persisted auth session id identity differs');
    }
    return { entry: stored.entry, value };
}

async function toPersistedAuthSession(session: IssuedAuthSession): Promise<PersistedAuthSession> {
    return decodePersistedAuthSession({
        clientId: session.clientId,
        username: session.username,
        sessionId: session.sessionId,
        accessTokenDigest: await hashAuthSecret(session.accessToken),
        issuedAtEpochMs: session.issuedAtEpochMs,
        expiresAtEpochMs: session.expiresAtEpochMs
    });
}

function toIssuedAuthSession(
    session: PersistedAuthSession,
    accessToken: string
): IssuedAuthSession {
    return { ...session, accessToken };
}
