import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import { encodeRuntimeStateJsonValue } from '../../../../runtime-state/runtime-state-json-store.ts';
import { computeWsOutboxInsert, type AppOutboxInsert } from '../../../app-outbox/app-outbox-insert.ts';
import {
    AGENT_SESSION_TICKETS_NAMESPACE,
    AUTH_SESSIONS_BY_SESSION_NAMESPACE,
    AUTH_SESSIONS_BY_TOKEN_NAMESPACE,
    AUTH_USERS_BY_CLIENT_ID_NAMESPACE,
    AUTH_USERS_BY_USERNAME_NAMESPACE,
    authClientIdKey,
    authNormalizedUsernameKey,
    authSessionKey,
    authTicketDigestKey,
    authTokenDigestKey,
    WS_AUTH_TICKETS_NAMESPACE
} from '../../persistence/auth-storage-keys.ts';
import { AUTH_ACCOUNT_SESSION_FENCES_NAMESPACE } from '../../persistence/persisted-account-session-fence.ts';
import type {
    AccountSessionFenceEntry,
    AuthMutationComputed,
    AuthMutationDomainComputed,
    AuthMutationRead,
    AuthPersistenceOperation,
    AuthSessionEntries,
    LogoutAuthSessionCommand
} from '../auth-mutation-contracts.ts';
import { toAccountSessionLogout, toAuthUserWithStatus } from './compute-auth-account-access.ts';
import { toUpgradedAuthUser } from './compute-auth-user-verifier-upgrade.ts';
import { toAuthLogoutProvenanceFacts } from './to-auth-logout-provenance-facts.ts';

export function computeAuthPersistence(
    computed: AuthMutationDomainComputed,
    kind: AuthMutationDomainComputed['command']['kind']
): AuthMutationComputed['persistence'] {
    if (computed.outcome !== 'write') {
        return { operations: [], logoutOutboxes: [] };
    }
    return {
        operations: computeAuthPersistenceOperations(computed, kind),
        logoutOutboxes: computeLogoutOutboxes(computed, kind)
    };
}

function computeAuthPersistenceOperations(
    computed: AuthMutationDomainComputed,
    kind: AuthMutationDomainComputed['command']['kind']
): readonly AuthPersistenceOperation[] {
    switch (kind) {
        case 'register-user':
            return computeUserRegistration(computed, kind);
        case 'upgrade-user-verifier':
            return computeUserVerifierUpgrade(computed, kind);
        case 'issue-session':
            return [
                ...(authCommand(computed, kind).authority.kind === 'registered-user'
                    ? [computeAccountSessionFence(
                        computed,
                        requireAuthRead(computed, kind).sessionFence,
                        authCommand(computed, kind).session.clientId
                    )]
                    : []),
                ...computeSessionWrites(computed.sessions[0].session, requireAuthRead(computed, kind))
            ];
        case 'logout-session':
            return computeLogoutDeletes(computed, kind);
        case 'issue-ws-ticket': {
            const issueWsCommand = authCommand(computed, kind);
            const issueWsRead = requireAuthRead(computed, kind);
            return [runtimeWrite({
                namespace: WS_AUTH_TICKETS_NAMESPACE,
                key: authTicketDigestKey(issueWsCommand.ticketRecord.ticketDigest),
                value: issueWsCommand.ticketRecord,
                expireAtEpochMs: issueWsCommand.ticketRecord.expiresAtEpochMs,
                expectedRevision: issueWsRead.expiredTicketEntry?.revision ?? null
            })];
        }
        case 'issue-agent-tickets':
            return computeAgentTicketWrites(computed, kind);
        case 'consume-agent-ticket': {
            const ticket = requireTicketEntry(requireAuthRead(computed, kind).ticket);
            return [runtimeDelete(
                AGENT_SESSION_TICKETS_NAMESPACE,
                ticket.entry.key,
                ticket.entry.revision
            )];
        }
        case 'set-account-access':
            return computeAccountAccessWrites(computed, kind);
    }
}

function computeAgentTicketWrites(
    computed: AuthMutationDomainComputed,
    kind: 'issue-agent-tickets'
): readonly AuthPersistenceOperation[] {
    const issueAgentRead = requireAuthRead(computed, kind);
    return [
        computeAccountSessionFence(
            computed,
            issueAgentRead.sessionFence,
            authCommand(computed, kind).authority.clientId
        ),
        ...computed.sessions.flatMap((session, index) => [
            ...computeSessionWrites(session.session, issueAgentRead.sessions[index]),
            runtimeWrite({
                namespace: AGENT_SESSION_TICKETS_NAMESPACE,
                key: authTicketDigestKey(computed.agentTickets[index].ticketDigest),
                value: computed.agentTickets[index],
                expireAtEpochMs: computed.agentTickets[index].expiresAtEpochMs,
                expectedRevision: issueAgentRead.expiredTicketEntries[index]?.revision ?? null
            })
        ])
    ];
}

function computeUserRegistration(
    computed: AuthMutationDomainComputed,
    kind: 'register-user'
): readonly AuthPersistenceOperation[] {
    const user = authCommand(computed, kind).user;
    const value = encodeRuntimeStateJsonValue(user);
    const expireAtIsoTimestamp = new Date(NEVER_EXPIRE_AT_TIMESTAMP).toISOString();
    return [
        {
            kind: 'insert',
            namespace: AUTH_USERS_BY_USERNAME_NAMESPACE,
            key: authNormalizedUsernameKey(user.normalizedUsername),
            value,
            expireAtIsoTimestamp,
            expectedRevision: null
        },
        {
            kind: 'insert',
            namespace: AUTH_USERS_BY_CLIENT_ID_NAMESPACE,
            key: authClientIdKey(user.clientId),
            value,
            expireAtIsoTimestamp,
            expectedRevision: null
        }
    ];
}

function computeUserVerifierUpgrade(
    computed: AuthMutationDomainComputed,
    kind: 'upgrade-user-verifier'
): readonly AuthPersistenceOperation[] {
    const read = requireAuthRead(computed, kind);
    if (read.byUsername === null || read.byClientId === null) {
        throw new TypeError('Auth verifier upgrade persistence requires both user rows');
    }
    const user = toUpgradedAuthUser(read.byUsername.value, authCommand(computed, kind));
    return [
        runtimeWrite({
            namespace: AUTH_USERS_BY_USERNAME_NAMESPACE,
            key: authNormalizedUsernameKey(user.normalizedUsername),
            value: user,
            expireAtEpochMs: NEVER_EXPIRE_AT_TIMESTAMP,
            expectedRevision: read.byUsername.entry.revision
        }),
        runtimeWrite({
            namespace: AUTH_USERS_BY_CLIENT_ID_NAMESPACE,
            key: authClientIdKey(user.clientId),
            value: user,
            expireAtEpochMs: NEVER_EXPIRE_AT_TIMESTAMP,
            expectedRevision: read.byClientId.entry.revision
        })
    ];
}

function computeSessionWrites(
    session: AuthMutationDomainComputed['sessions'][number]['session'],
    read: AuthSessionEntries
): readonly AuthPersistenceOperation[] {
    return [
        runtimeWrite({
            namespace: AUTH_SESSIONS_BY_TOKEN_NAMESPACE,
            key: authTokenDigestKey(session.accessTokenDigest),
            value: session,
            expireAtEpochMs: session.expiresAtEpochMs,
            expectedRevision: read.expiredByTokenEntry?.revision ?? null
        }),
        runtimeWrite({
            namespace: AUTH_SESSIONS_BY_SESSION_NAMESPACE,
            key: authSessionKey(session.sessionId),
            value: session,
            expireAtEpochMs: session.expiresAtEpochMs,
            expectedRevision: read.expiredBySessionEntry?.revision ?? null
        })
    ];
}

function computeLogoutDeletes(
    computed: AuthMutationDomainComputed,
    kind: 'logout-session'
): readonly AuthPersistenceOperation[] {
    const command = authCommand(computed, kind);
    const read = requireAuthRead(computed, kind);
    if (read.bySession === null || read.byToken === null) {
        return [];
    }
    return [
        runtimeDelete(
            AUTH_SESSIONS_BY_SESSION_NAMESPACE,
            authSessionKey(command.expected.sessionId),
            read.bySession.entry.revision
        ),
        runtimeDelete(
            AUTH_SESSIONS_BY_TOKEN_NAMESPACE,
            read.byToken.entry.key,
            read.byToken.entry.revision
        )
    ];
}

function computeLogoutOutboxes(
    computed: AuthMutationDomainComputed,
    kind: AuthMutationDomainComputed['command']['kind']
): AuthMutationComputed['persistence']['logoutOutboxes'] {
    switch (kind) {
        case 'logout-session': {
            const read = requireAuthRead(computed, kind);
            return read.bySession === null || read.byToken === null
                ? []
                : computed.logoutOutboxes.map((entry) => toLogoutOutboxInsert(authCommand(computed, kind), entry));
        }
        case 'set-account-access': {
            const { sessions } = requireAuthRead(computed, kind);
            return computed.logoutOutboxes.map((entry, index) =>
                toLogoutOutboxInsert(
                    toAccountSessionLogout(authCommand(computed, kind), sessions[index].bySession.value),
                    entry
                )
            );
        }
        default:
            return [];
    }
}

function toLogoutOutboxInsert(command: LogoutAuthSessionCommand, entry: ResourceEntry): AppOutboxInsert {
    return computeWsOutboxInsert({
        entry,
        admissionNamespace: null,
        provenance: toAuthLogoutProvenanceFacts(command, decodePersistedALMessage(entry.resource))
    });
}

/** The fence is the first guard of a block and of the new session it may overlap with. */
function computeAccountAccessWrites(
    computed: AuthMutationDomainComputed,
    kind: 'set-account-access'
): readonly AuthPersistenceOperation[] {
    const command = authCommand(computed, kind);
    const read = requireAuthRead(computed, kind);
    if (read.byUsername === null || read.byClientId === null) {
        throw new TypeError('Auth account access persistence requires both user rows');
    }
    const user = toAuthUserWithStatus(read.byUsername.value, command);
    return [
        computeAccountSessionFence(computed, read.sessionFence, user.clientId),
        runtimeWrite({
            namespace: AUTH_USERS_BY_USERNAME_NAMESPACE,
            key: authNormalizedUsernameKey(user.normalizedUsername),
            value: user,
            expireAtEpochMs: NEVER_EXPIRE_AT_TIMESTAMP,
            expectedRevision: read.byUsername.entry.revision
        }),
        runtimeWrite({
            namespace: AUTH_USERS_BY_CLIENT_ID_NAMESPACE,
            key: authClientIdKey(user.clientId),
            value: user,
            expireAtEpochMs: NEVER_EXPIRE_AT_TIMESTAMP,
            expectedRevision: read.byClientId.entry.revision
        }),
        ...read.sessions.flatMap(({ bySession, byToken }) => [
            runtimeDelete(AUTH_SESSIONS_BY_SESSION_NAMESPACE, bySession.entry.key, bySession.entry.revision),
            ...(byToken === null
                ? []
                : [runtimeDelete(AUTH_SESSIONS_BY_TOKEN_NAMESPACE, byToken.entry.key, byToken.entry.revision)])
        ])
    ];
}

function computeAccountSessionFence(
    computed: AuthMutationDomainComputed,
    fence: AccountSessionFenceEntry | null,
    clientId: string
): AuthPersistenceOperation {
    return runtimeWrite({
        namespace: AUTH_ACCOUNT_SESSION_FENCES_NAMESPACE,
        key: authClientIdKey(clientId),
        value: { clientId, advancedAtEpochMs: computed.command.capturedAtEpochMs },
        expireAtEpochMs: NEVER_EXPIRE_AT_TIMESTAMP,
        expectedRevision: fence?.entry.revision ?? null
    });
}

function requireAuthRead<Kind extends AuthMutationRead['kind']>(
    computed: AuthMutationDomainComputed,
    _kind: Kind
): Extract<AuthMutationRead, { kind: Kind; }> {
    return computed.read as Extract<AuthMutationRead, { kind: Kind; }>;
}

function authCommand<Kind extends AuthMutationDomainComputed['command']['kind']>(
    computed: AuthMutationDomainComputed,
    _kind: Kind
): Extract<AuthMutationDomainComputed['command'], { kind: Kind; }> {
    return computed.command as Extract<AuthMutationDomainComputed['command'], { kind: Kind; }>;
}

function requireTicketEntry<Entry>(entry: Entry | null): Entry {
    if (entry === null) {
        throw new TypeError('Auth ticket persistence requires the computed ticket read');
    }
    return entry;
}

interface AuthRuntimeWriteInput {
    readonly namespace: string;
    readonly key: string;
    readonly value: object;
    readonly expireAtEpochMs: number;
    readonly expectedRevision: number | null;
}

function runtimeWrite(input: AuthRuntimeWriteInput): AuthPersistenceOperation {
    const stored = {
        namespace: input.namespace,
        key: input.key,
        value: encodeRuntimeStateJsonValue(input.value),
        expireAtIsoTimestamp: new Date(input.expireAtEpochMs).toISOString()
    };
    return input.expectedRevision === null
        ? { ...stored, kind: 'insert', expectedRevision: null }
        : { ...stored, kind: 'update', expectedRevision: input.expectedRevision };
}

function runtimeDelete(
    namespace: string,
    key: string,
    expectedRevision: number
): AuthPersistenceOperation {
    return { kind: 'delete', namespace, key, expectedRevision };
}
