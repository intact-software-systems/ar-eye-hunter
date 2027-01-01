import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { computeRuntimeStateGuardedBatchWrite } from '../../runtime-state/guarded-batch/compute-runtime-state-guarded-batch-write.ts';
import type {
    RuntimeStateGuardedBatchDelete,
    RuntimeStateGuardedBatchEffect,
    RuntimeStateGuardedBatchWrite
} from '../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import type { RuntimeStateObservations } from '../../runtime-state/observation/runtime-state-observation.ts';
import {
    encodeRuntimeStateJsonValue,
    type RuntimeStateEntryValue
} from '../../runtime-state/runtime-state-json-store.ts';
import type { RuntimeStateEntry } from '../../runtime-state/runtime-state-repository.ts';
import { computeWsOutboxInsert, type AppOutboxInsert } from '../app-outbox/app-outbox-insert.ts';
import type { AuthAccountSessionEntries, LogoutAuthSessionCommand } from '../auth/mutation/auth-mutation-contracts.ts';
import { AuthMutationRejectedError } from '../auth/mutation/auth-mutation-rejected-error.ts';
import { toAuthLogoutOutbox } from '../auth/mutation/compute/to-auth-logout-outbox.ts';
import { toAuthLogoutProvenanceFacts } from '../auth/mutation/compute/to-auth-logout-provenance-facts.ts';
import {
    AUTH_SESSIONS_BY_SESSION_NAMESPACE,
    AUTH_SESSIONS_BY_TOKEN_NAMESPACE,
    authSessionKey
} from '../auth/persistence/auth-storage-keys.ts';
import {
    AUTH_USERS_BY_CLIENT_ID_NAMESPACE,
    AUTH_USERS_BY_USERNAME_NAMESPACE,
    authClientIdKey
} from '../auth/persistence/auth-storage-keys.ts';
import {
    AUTH_ACCOUNT_SESSION_FENCES_NAMESPACE
} from '../auth/persistence/persisted-account-session-fence.ts';
import type { PersistedAuthUser } from '../auth/persistence/persisted-auth-user.ts';
import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';
import {
    computeSessionObservations,
    validateAccountRemovalAuthority,
    type AccountRemovalAuthorityRead
} from './account-removal-authority.ts';
import type { AccountClosed, CloseAccountCommand } from './account-removal-command.ts';
import { isAccountRemovalSession, toAccountRemovalSession } from './account-removal-session.ts';

export interface AccountClosureRead extends AccountRemovalAuthorityRead {
    readonly byUsername: RuntimeStateEntryValue<PersistedAuthUser> | null;
    readonly byClientId: RuntimeStateEntryValue<PersistedAuthUser> | null;
    readonly sessionFence: RuntimeStateEntry | null;
    readonly sessions: readonly AuthAccountSessionEntries[];
    readonly serviceId: string;
    readonly traceId: string;
}

export interface AccountClosureComputed {
    readonly storage: RuntimeStateGuardedBatchWrite;
    readonly documents: readonly [];
    readonly sharedEdits: readonly [];
    readonly observations: RuntimeStateObservations;
    readonly outbox: readonly AppOutboxInsert[];
    readonly result: AccountClosed;
}

export function validateAccountClosure(
    command: CloseAccountCommand,
    read: AccountClosureRead
): readonly AuthMutationRejectedError[] {
    const issues = [...validateAccountRemovalAuthority(command.administrator, read)];
    const user = read.byClientId?.value;
    if (user === undefined) {
        return read.targetIsAdministrator
            ? issues
            : [...issues, new AuthMutationRejectedError('Account not found', 404)];
    }
    if (command.confirmUsername !== user.username) {
        issues.push(new AuthMutationRejectedError('The confirmation differs from the account\'s username', 409));
    }
    if (read.byUsername === null || read.byUsername.value.clientId !== user.clientId) {
        issues.push(new AuthMutationRejectedError('Account rows are inconsistent', 500));
    }
    return issues;
}

export function computeAccountClosure(command: CloseAccountCommand, read: AccountClosureRead): AccountClosureComputed {
    const { byClientId, byUsername } = read;
    if (byClientId === null || byUsername === null) {
        throw new TypeError('An account closure needs both account rows');
    }
    const playerSessions = read.sessions.filter(({ bySession }) => !isAccountRemovalSession(bySession.value));
    const result: AccountClosed = {
        clientId: byClientId.value.clientId,
        username: byClientId.value.username,
        endedSessionCount: playerSessions.length,
        closedAtEpochMs: read.nowEpochMs
    };
    const value = encodeRuntimeStateJsonValue({
        ...byClientId.value,
        status: 'disabled',
        updatedAtEpochMs: read.nowEpochMs
    });
    const rows = { value, expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP, operation: 'update' as const };
    return {
        storage: computeRuntimeStateGuardedBatchWrite({
            guard: {
                ...rows,
                namespace: AUTH_USERS_BY_CLIENT_ID_NAMESPACE,
                key: byClientId.entry.key,
                expectedRevision: byClientId.entry.revision
            },
            effects: [
                {
                    ...rows,
                    effectId: 'username',
                    namespace: AUTH_USERS_BY_USERNAME_NAMESPACE,
                    key: byUsername.entry.key,
                    expectedRevision: byUsername.entry.revision
                },
                toSessionFenceEffect(result, read.sessionFence),
                ...read.sessions.flatMap(toSessionDeletes),
                toRemovalSessionInsert(result, command.requestId)
            ]
        }),
        documents: [],
        sharedEdits: [],
        observations: computeSessionObservations([read.administrator]),
        outbox: playerSessions.map((session) => toSessionEndNotice(session, command, read)),
        result
    };
}

/** A sign-in that read the older fence then conflicts with the closure instead of outliving it. */
function toSessionFenceEffect(result: AccountClosed, fence: RuntimeStateEntry | null): RuntimeStateGuardedBatchEffect {
    const row = {
        effectId: 'session-fence',
        namespace: AUTH_ACCOUNT_SESSION_FENCES_NAMESPACE,
        key: authClientIdKey(result.clientId),
        value: encodeRuntimeStateJsonValue({ clientId: result.clientId, advancedAtEpochMs: result.closedAtEpochMs }),
        expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
    };
    return fence === null
        ? { ...row, operation: 'insert' }
        : { ...row, operation: 'update', expectedRevision: fence.revision };
}

function toSessionDeletes(
    { bySession, byToken }: AuthAccountSessionEntries
): readonly (RuntimeStateGuardedBatchDelete & { readonly effectId: string; })[] {
    const toDelete = (namespace: string, { key, revision }: RuntimeStateEntry) => ({
        operation: 'delete' as const,
        effectId: `${namespace}/${key}`,
        namespace,
        key,
        expectedRevision: revision
    });
    return [
        toDelete(AUTH_SESSIONS_BY_SESSION_NAMESPACE, bySession.entry),
        ...(byToken === null ? [] : [toDelete(AUTH_SESSIONS_BY_TOKEN_NAMESPACE, byToken.entry)])
    ];
}

function toRemovalSessionInsert(result: AccountClosed, requestId: string): RuntimeStateGuardedBatchEffect {
    const session = toAccountRemovalSession(result, requestId);
    return {
        operation: 'insert',
        effectId: 'removal-session',
        namespace: AUTH_SESSIONS_BY_SESSION_NAMESPACE,
        key: authSessionKey(session.sessionId),
        value: encodeRuntimeStateJsonValue(session),
        expireAtTimestamp: session.expiresAtEpochMs
    };
}

/** Each session ends as its own logout ends it: the server that holds its connection closes it. */
function toSessionEndNotice(
    { bySession }: AuthAccountSessionEntries,
    command: CloseAccountCommand,
    read: AccountClosureRead
): AppOutboxInsert {
    const logout: LogoutAuthSessionCommand = {
        version: 1,
        kind: 'logout-session',
        requestId: `account-removal-${
            computeSha256CanonicalJson({ requestId: command.requestId, sessionId: bySession.value.sessionId })
        }`,
        capturedAtEpochMs: read.nowEpochMs,
        expected: bySession.value
    };
    const entry = toAuthLogoutOutbox(logout, read);
    return computeWsOutboxInsert({
        entry,
        admissionNamespace: null,
        provenance: toAuthLogoutProvenanceFacts(logout, decodePersistedALMessage(entry.resource))
    });
}
