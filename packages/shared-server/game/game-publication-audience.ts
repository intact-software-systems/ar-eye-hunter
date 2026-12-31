import type { GroupScope } from '@shared/api/group-types.ts';

import {
    AUTH_SESSIONS_BY_SESSION_NAMESPACE,
    AUTH_USERS_BY_CLIENT_ID_NAMESPACE,
    authClientIdKey,
    authSessionKey
} from '../rallar-system/auth/persistence/auth-storage-keys.ts';
import { decodePersistedAuthSession } from '../rallar-system/auth/persistence/persisted-auth-session.ts';
import { decodePersistedAuthUser } from '../rallar-system/auth/persistence/persisted-auth-user.ts';
import { decodePersistedClientPrincipal } from '../rallar-system/client-state/persistence/client-state-persistence-codec.ts';
import { clientStatePrincipalStorageKey } from '../rallar-system/client-state/persistence/client-state-principal-storage-key.ts';
import { CLIENT_STATE_PRINCIPALS_NAMESPACE } from '../rallar-system/client-state/persistence/client-state-runtime-namespaces.ts';
import { FRIENDS_PROFILE_NAMESPACE, friendsProfileKey } from '../rallar-system/friends/friends-profile.ts';
import { decodeFriendsProfileRead } from '../rallar-system/friends/friends-repository.ts';
import { decodeJsonWireText } from '../rallar-system/protocol/json-wire-identity.ts';
import type { RuntimeStateObservation } from '../runtime-state/observation/runtime-state-observation.ts';
import { assertRuntimeStateReadBatchResult } from '../runtime-state/read-batch/assert-runtime-state-read-batch-result.ts';
import type { RuntimeStateReadBatchKeySelector } from '../runtime-state/read-batch/runtime-state-read-batch.ts';
import type { RuntimeStateEntry, RuntimeStateRepositoryLike } from '../runtime-state/runtime-state-repository.ts';

export interface PublicationAccount {
    readonly clientId: string;
    readonly sessionId: string;
    readonly issuedAtEpochMs: number;
    readonly expiresAtEpochMs: number;
}

export interface PublicationAudience {
    readonly permitted: boolean;
    readonly deadline: number;
    readonly observations: readonly RuntimeStateObservation[];
}

export interface PublicationAudienceDependencies {
    readonly runtime: Pick<RuntimeStateRepositoryLike, 'readRuntimeStateBatch'>;
    readonly scope: GroupScope;
    readonly staticAccounts: ReadonlySet<string>;
    readonly now: () => number;
}

export async function readPublicationAudience(
    dependencies: PublicationAudienceDependencies,
    actor: PublicationAccount,
    players: readonly string[]
): Promise<PublicationAudience> {
    const { runtime, scope, staticAccounts, now } = dependencies;
    const ids = new Set([...players, actor.clientId]);
    const session = authSessionKey(actor.sessionId);
    const selectors = [
        selector(AUTH_SESSIONS_BY_SESSION_NAMESPACE, session),
        ...[...ids].flatMap((principalId) => [
            selector(AUTH_USERS_BY_CLIENT_ID_NAMESPACE, authClientIdKey(principalId)),
            selector(CLIENT_STATE_PRINCIPALS_NAMESPACE, clientStatePrincipalStorageKey({ ...scope, principalId })),
            selector(FRIENDS_PROFILE_NAMESPACE, friendsProfileKey(principalId))
        ])
    ];
    const rows = assertRuntimeStateReadBatchResult(selectors, await runtime.readRuntimeStateBatch(selectors));
    const entries = new Map(rows.map((row) => [row.selectorId, row.entries[0]]));
    const observations = selectors.map(({ namespace, key }) => ({ namespace, key, entry: entries.get(key) ?? null }));
    const deadline = Math.min(
        actor.expiresAtEpochMs,
        ...rows.flatMap((row) => row.entries.map((entry) => entry.expireAtTimestamp))
    );
    const permitted = deadline > now() && currentSession(entries.get(session), actor) &&
        [...ids].every((principalId) => {
            const ref = { ...scope, principalId };
            const principal = entries.get(clientStatePrincipalStorageKey(ref));
            const user = entries.get(authClientIdKey(principalId));
            const profile = decodeFriendsProfileRead(principalId, entries.get(friendsProfileKey(principalId))).profile;
            return !!principal &&
                decodePersistedClientPrincipal(JSON.parse(principal.value), ref).status === 'active' &&
                (user ? activeAccount(user, principalId) : staticAccounts.has(principalId)) &&
                !profile.contacts.some((row) => row.status === 'blocked' && ids.has(row.principalId));
        });
    return { permitted, deadline, observations };
}

function selector(namespace: string, key: string): RuntimeStateReadBatchKeySelector {
    return { selectorId: key, kind: 'key', namespace, key };
}

function currentSession(entry: RuntimeStateEntry | undefined, actor: PublicationAccount) {
    if (!entry) {
        return false;
    }
    const stored = decodePersistedAuthSession(decodeJsonWireText(entry.value));
    if (stored.sessionId !== actor.sessionId) {
        throw new TypeError('Invalid account session slot');
    }
    return !stored.guestRoom && stored.clientId === actor.clientId &&
        stored.issuedAtEpochMs === actor.issuedAtEpochMs && stored.expiresAtEpochMs === actor.expiresAtEpochMs;
}

function activeAccount(entry: RuntimeStateEntry, principalId: string) {
    const user = decodePersistedAuthUser(decodeJsonWireText(entry.value));
    if (user.clientId !== principalId) {
        throw new TypeError('Invalid account slot');
    }
    return user.status === 'active';
}
