import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import { computeSha256CanonicalJson } from '../../../protocol/compute-sha256-canonical-json.ts';
import {
    AUTH_SESSIONS_BY_SESSION_NAMESPACE,
    AUTH_SESSIONS_BY_TOKEN_NAMESPACE,
    AUTH_USERS_BY_CLIENT_ID_NAMESPACE,
    AUTH_USERS_BY_USERNAME_NAMESPACE,
    authClientIdKey,
    authNormalizedUsernameKey
} from '../../persistence/auth-storage-keys.ts';
import { AUTH_ACCOUNT_SESSION_FENCES_NAMESPACE } from '../../persistence/persisted-account-session-fence.ts';
import type { PersistedAuthSession } from '../../persistence/persisted-auth-session.ts';
import type { PersistedAuthUser } from '../../persistence/persisted-auth-user.ts';
import type {
    AccountSessionFenceEntry,
    AuthMutationCommand,
    AuthMutationRead,
    AuthPersistenceOperation,
    LogoutAuthSessionCommand
} from '../auth-mutation-contracts.ts';
import { toAuthRuntimeDelete, toAuthRuntimeWrite } from './to-auth-persistence-operation.ts';

type AuthAccountRead = Extract<AuthMutationRead, { kind: 'set-account-access' | 'change-password'; }>;

interface ComputeAuthAccountWritesInput {
    readonly command: Pick<AuthMutationCommand, 'capturedAtEpochMs'>;
    readonly read: Pick<AuthAccountRead, 'byUsername' | 'byClientId' | 'sessionFence' | 'sessions'>;
    readonly toUser: (user: PersistedAuthUser) => PersistedAuthUser;
}

/** Rewrites an account and ends the sessions that were read. Its fence is the first guard of this and of a new session. */
export function computeAuthAccountWrites(input: ComputeAuthAccountWritesInput): readonly AuthPersistenceOperation[] {
    const { command, read } = input;
    if (read.byUsername === null || read.byClientId === null) {
        throw new TypeError('Auth account persistence requires both user rows');
    }
    const user = input.toUser(read.byUsername.value);
    return [
        computeAccountSessionFence(command.capturedAtEpochMs, read.sessionFence, user.clientId),
        toAuthRuntimeWrite({
            namespace: AUTH_USERS_BY_USERNAME_NAMESPACE,
            key: authNormalizedUsernameKey(user.normalizedUsername),
            value: user,
            expireAtEpochMs: NEVER_EXPIRE_AT_TIMESTAMP,
            expectedRevision: read.byUsername.entry.revision
        }),
        toAuthRuntimeWrite({
            namespace: AUTH_USERS_BY_CLIENT_ID_NAMESPACE,
            key: authClientIdKey(user.clientId),
            value: user,
            expireAtEpochMs: NEVER_EXPIRE_AT_TIMESTAMP,
            expectedRevision: read.byClientId.entry.revision
        }),
        ...read.sessions.flatMap(({ bySession, byToken }) => [
            toAuthRuntimeDelete({ ...bySession.entry, namespace: AUTH_SESSIONS_BY_SESSION_NAMESPACE }),
            ...(byToken === null
                ? []
                : [toAuthRuntimeDelete({ ...byToken.entry, namespace: AUTH_SESSIONS_BY_TOKEN_NAMESPACE })])
        ])
    ];
}

export function computeAccountSessionFence(
    advancedAtEpochMs: number,
    fence: AccountSessionFenceEntry | null,
    clientId: string
): AuthPersistenceOperation {
    return toAuthRuntimeWrite({
        namespace: AUTH_ACCOUNT_SESSION_FENCES_NAMESPACE,
        key: authClientIdKey(clientId),
        value: { clientId, advancedAtEpochMs },
        expireAtEpochMs: NEVER_EXPIRE_AT_TIMESTAMP,
        expectedRevision: fence?.entry.revision ?? null
    });
}

/** An account's command ends each session as that session's own logout does, under an id within the request. */
export function toAccountSessionLogout(
    command: Pick<AuthMutationCommand, 'requestId' | 'capturedAtEpochMs'>,
    session: PersistedAuthSession
): LogoutAuthSessionCommand {
    return {
        version: 1,
        kind: 'logout-session',
        requestId: `account-session-end-${
            computeSha256CanonicalJson({ requestId: command.requestId, sessionId: session.sessionId })
        }`,
        capturedAtEpochMs: command.capturedAtEpochMs,
        expected: session
    };
}
