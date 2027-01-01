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
import type {
    AuthMutationComputed,
    AuthMutationDomainComputed,
    AuthMutationRead,
    AuthPersistenceOperation,
    AuthSessionEntries,
    LogoutAuthSessionCommand
} from '../auth-mutation-contracts.ts';
import { toAuthUserWithStatus } from './compute-auth-account-access.ts';
import {
    computeAccountSessionFence,
    computeAuthAccountWrites,
    toAccountSessionLogout
} from './compute-auth-account-writes.ts';
import { computeAuthPasswordReplacementWrites, toAuthUserWithVerifier } from './compute-auth-password-replacement.ts';
import { computeAuthPasswordResetWrites } from './compute-auth-password-reset-issue.ts';
import { toAuthLogoutProvenanceFacts } from './to-auth-logout-provenance-facts.ts';
import { toAuthRuntimeDelete, toAuthRuntimeWrite } from './to-auth-persistence-operation.ts';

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
                        computed.command.capturedAtEpochMs,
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
            return [toAuthRuntimeWrite({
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
            return [toAuthRuntimeDelete({
                namespace: AGENT_SESSION_TICKETS_NAMESPACE,
                key: ticket.entry.key,
                revision: ticket.entry.revision
            })];
        }
        case 'set-account-access':
            return computeAuthAccountWrites({
                command: computed.command,
                read: requireAuthRead(computed, kind),
                toUser: (user) => toAuthUserWithStatus(user, authCommand(computed, kind))
            });
        case 'change-password':
        case 'reset-password':
            return computeAuthPasswordReplacementWrites(authCommand(computed, kind), requireAuthRead(computed, kind));
        case 'issue-password-reset':
            return computeAuthPasswordResetWrites(authCommand(computed, kind), requireAuthRead(computed, kind));
    }
}

function computeAgentTicketWrites(
    computed: AuthMutationDomainComputed,
    kind: 'issue-agent-tickets'
): readonly AuthPersistenceOperation[] {
    const issueAgentRead = requireAuthRead(computed, kind);
    return [
        computeAccountSessionFence(
            computed.command.capturedAtEpochMs,
            issueAgentRead.sessionFence,
            authCommand(computed, kind).authority.clientId
        ),
        ...computed.sessions.flatMap((session, index) => [
            ...computeSessionWrites(session.session, issueAgentRead.sessions[index]),
            toAuthRuntimeWrite({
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
    const user = toAuthUserWithVerifier(read.byUsername.value, authCommand(computed, kind));
    return [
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
        })
    ];
}

function computeSessionWrites(
    session: AuthMutationDomainComputed['sessions'][number]['session'],
    read: AuthSessionEntries
): readonly AuthPersistenceOperation[] {
    return [
        toAuthRuntimeWrite({
            namespace: AUTH_SESSIONS_BY_TOKEN_NAMESPACE,
            key: authTokenDigestKey(session.accessTokenDigest),
            value: session,
            expireAtEpochMs: session.expiresAtEpochMs,
            expectedRevision: read.expiredByTokenEntry?.revision ?? null
        }),
        toAuthRuntimeWrite({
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
        toAuthRuntimeDelete({
            namespace: AUTH_SESSIONS_BY_SESSION_NAMESPACE,
            key: authSessionKey(command.expected.sessionId),
            revision: read.bySession.entry.revision
        }),
        toAuthRuntimeDelete({
            namespace: AUTH_SESSIONS_BY_TOKEN_NAMESPACE,
            key: read.byToken.entry.key,
            revision: read.byToken.entry.revision
        })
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
        case 'set-account-access':
        case 'change-password':
        case 'reset-password': {
            const { sessions } = requireAuthRead(computed, kind);
            return computed.logoutOutboxes.map((entry, index) =>
                toLogoutOutboxInsert(
                    toAccountSessionLogout(computed.command, sessions[index].bySession.value),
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
