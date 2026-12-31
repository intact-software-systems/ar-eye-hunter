import { Temporal } from '@js-temporal/polyfill';
import { AL_MESSAGE_ENVELOPE_VERSION, newALRoute } from '@shared/al-contracts/al-contract.ts';
import type { AdminAccountAccessResponse } from '@shared/api/admin-moderation/admin-account-access.ts';
import type { AdminPasswordResetResponse } from '@shared/api/admin-moderation/admin-password-reset.ts';
import type {
    AgentSessionTicketResponse,
    AuthSession,
    LoginResponse,
    LogoutResponse,
    PasswordReplacedResponse,
    RegisterRequest,
    RegisterResponse,
    ResetPasswordRequest,
    WebSocketTicketResponse
} from '@shared/api/api-config.ts';
import { toAppQueueCreatedBy, toAppQueueKey } from '@shared/queuebox/AppQueueIdentity.ts';
import {
    EntityStatus,
    NEVER_EXPIRE_TS,
    type Key,
    type ResourceEntry
} from '@shared/queuebox/ResourceEntry.ts';
import { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { isPostgresServerFailure } from '../../../postgres/postgres-failure.ts';
import type { RuntimeStateEntryValue } from '../../../runtime-state/runtime-state-json-store.ts';
import { validateAppInboxCommandIdentity } from '../../app-inbox/app-inbox-command-identity.ts';
import {
    AppInboxIdempotencyConflictError,
    AppInboxType,
    type AppInboxEnqueue
} from '../../app-inbox/app-inbox-contracts.ts';
import {
    classifyAppInboxError,
    toAppInboxErrorCode,
    type AppInboxErrorClassification
} from '../../app-inbox/app-inbox-error-classification.ts';
import {
    toUnavailableAppInboxFailure,
    toUnexpectedAppInboxFailure,
    type AppInboxFailure
} from '../../app-inbox/app-inbox-failure.ts';
import type { AppInboxOptions } from '../../app-inbox/app-inbox-options.ts';
import type { AppInboxEntryRepository, AppInboxResultRepository } from '../../app-inbox/app-inbox-persistence-ports.ts';
import { toStorableAppInboxMessage } from '../../app-inbox/app-inbox-queue-entry.ts';
import { encodeAppInboxCommand, encodeAppInboxResult } from '../../app-inbox/app-inbox-registration-codecs.ts';
import type { AppInboxResultWaiter } from '../../app-inbox/client/app-inbox-result-waiter.ts';
import { createAppInboxClientRuntime } from '../../app-inbox/client/create-app-inbox-client-runtime.ts';
import { AppInboxHandlerRegistry } from '../../app-inbox/handler/app-inbox-handler-registry.ts';
import { createAppInboxHandlerRuntime } from '../../app-inbox/handler/app-inbox-handler-runtime.ts';
import type { RallarTimingSink } from '../../observability/timing.ts';
import type { AuthMutationService } from '../auth-mutation-service.ts';
import type { AuthCredentialIssuer } from '../credentials/auth-credential-issuer.ts';
import { AuthPasswordDerivationAdmission } from '../credentials/auth-password-derivation-admission.ts';
import {
    createAuthPasswordVerifier,
    createRandomAuthPasswordSalt,
    verifyAuthUserPassword,
    type AuthPasswordVerifier
} from '../credentials/auth-password-verifier.ts';
import { constantTimeAuthDigestEqual } from '../credentials/constant-time-auth-digest-equal.ts';
import { hashAuthSecret } from '../credentials/hash-auth-secret.ts';
import { normalizeAuthUsername } from '../credentials/normalize-auth-username.ts';
import { hashPasswordResetCode, PASSWORD_RESET_CODE_TTL_MS } from '../credentials/password-reset-code.ts';
import type { LoginClientData } from '../login/authenticate-auth-user.ts';
import { prepareAuthUserRegistrationVerifier, validatePassword } from '../login/prepare-auth-user-registration.ts';
import type {
    AuthAccountTarget,
    AuthMutationIntent,
    AuthMutationPublicResult,
    AuthMutationResult,
    AuthSessionAuthority,
    AuthUserVerifierUpgradeResponse,
    ChangeAuthPasswordIntent,
    ConsumeAuthAgentTicketIntent,
    IssueAuthAgentTicketsIntent,
    IssueAuthPasswordResetIntent,
    IssueAuthSessionIntent,
    IssueAuthWsTicketIntent,
    LogoutAuthSessionIntent,
    RegisterAuthUserIntent,
    ResetAuthPasswordIntent,
    SetAuthAccountAccessIntent,
    UpgradeAuthUserVerifierIntent
} from '../mutation/auth-mutation-contracts.ts';
import { AuthMutationRejectedError, PASSWORD_RESET_CODE_REFUSAL } from '../mutation/auth-mutation-rejected-error.ts';
import { NO_PASSWORD_REFUSAL } from '../mutation/compute/compute-auth-password-replacement.ts';
import { decodeAuthMutationIntent } from '../mutation/decode-auth-mutation-intent.ts';
import { decodeAuthMutationResult } from '../mutation/decode-auth-mutation-result.ts';
import { toAuthMutationPublicResult } from '../mutation/to-auth-mutation-public-result.ts';
import type { IssuedAuthSession } from '../persistence/auth-session-types.ts';
import type { PersistedAuthSession } from '../persistence/persisted-auth-session.ts';
import type { AuthUserStatus, PersistedAuthUser } from '../persistence/persisted-auth-user.ts';
import { isPasswordResetAccepted } from '../persistence/persisted-password-reset.ts';
import {
    AUTH_STATE_APP_INBOX_TOPIC,
    toAuthAccountTargetContextId,
    toAuthAppInboxType,
    toAuthCredentialContextId,
    toAuthIntentContextId,
    toAuthIntentSenderId,
    toAuthSessionContextId,
    toAuthUsernameContextId
} from './auth-app-inbox-routing.ts';
import { AuthInboxHandler } from './auth-inbox-handler.ts';

interface AuthInboxRepository {
    findByKey(key: Key): Promise<ResourceEntry | null>;
    writeMaterializedIfAbsentOrReplaceExpired(
        placeholder: ResourceEntry,
        materialize: () => Promise<ResourceEntry>
    ): Promise<ResourceEntry>;
}

const AUTH_TYPES = [
    AppInboxType.AUTH_USER_REGISTER,
    AppInboxType.AUTH_USER_VERIFIER_UPGRADE,
    AppInboxType.AUTH_SESSION_ISSUE,
    AppInboxType.AUTH_SESSION_LOGOUT,
    AppInboxType.AUTH_WS_TICKET_ISSUE,
    AppInboxType.AUTH_AGENT_SESSION_TICKETS_ISSUE,
    AppInboxType.AUTH_AGENT_SESSION_TICKET_CONSUME,
    AppInboxType.AUTH_ACCOUNT_ACCESS_SET,
    AppInboxType.AUTH_PASSWORD_CHANGE,
    AppInboxType.AUTH_PASSWORD_RESET_ISSUE,
    AppInboxType.AUTH_PASSWORD_RESET
] as const;

export namespace AppAuthInboxService {
    export interface Dependencies {
        readonly inboxQueueReader: InboxQueueReader;
        readonly resourceInboxRepository: AppInboxEntryRepository & AuthInboxRepository;
        readonly resourceInboxResultsRepository: AppInboxResultRepository;
        readonly database: PSqlSql;
        readonly authMutationService: AuthMutationService;
        readonly credentialIssuer: AuthCredentialIssuer;
        readonly passwordDerivationAdmission: AuthPasswordDerivationAdmission;
    }

    export interface Config {
        readonly serviceId: string;
        readonly finishedRetentionMs: number;
        readonly timing?: RallarTimingSink;
        readonly options?: AppInboxOptions;
        readonly wakeOwningQueue?: () => void;
        readonly authFactNowEpochMs?: () => number;
        readonly newAuthMessageId?: () => string;
    }

    export interface RequestIdentity {
        readonly requestId: string;
        readonly traceId: string;
    }
}

export class AppAuthInboxService {
    private readonly resultWaiter: AppInboxResultWaiter;
    private readonly handlers: AppInboxHandlerRegistry;
    private readonly authInboxHandler: AuthInboxHandler;
    private readonly authInboxRepository: AuthInboxRepository;
    private readonly authFactNowEpochMs: () => number;
    private readonly newAuthMessageId: () => string;

    public readonly authMutationService: AuthMutationService;
    public readonly credentialIssuer: AuthCredentialIssuer;
    private readonly passwordDerivationAdmission: AuthPasswordDerivationAdmission;

    constructor(dependencies: AppAuthInboxService.Dependencies, config: AppAuthInboxService.Config) {
        this.resultWaiter = createAppInboxClientRuntime({
            inboxQueueReader: dependencies.inboxQueueReader,
            resourceInboxRepository: dependencies.resourceInboxRepository,
            resourceInboxResultsRepository: dependencies.resourceInboxResultsRepository,
            serviceId: config.serviceId,
            defaultTopicId: AUTH_STATE_APP_INBOX_TOPIC,
            timing: config.timing,
            options: config.options,
            wakeOwningQueue: config.wakeOwningQueue
        }).resultWaiter;
        const handlerRuntime = createAppInboxHandlerRuntime({
            inboxQueueReader: dependencies.inboxQueueReader,
            resultRepository: dependencies.resourceInboxResultsRepository,
            database: dependencies.database,
            serviceId: config.serviceId,
            finishedRetentionMs: config.finishedRetentionMs,
            timing: config.timing,
            options: config.options
        });
        this.handlers = handlerRuntime.registry;
        this.authMutationService = dependencies.authMutationService;
        this.credentialIssuer = dependencies.credentialIssuer;
        this.passwordDerivationAdmission = dependencies.passwordDerivationAdmission;
        this.authInboxRepository = dependencies.resourceInboxRepository;
        this.authFactNowEpochMs = config.authFactNowEpochMs ?? Date.now;
        this.newAuthMessageId = config.newAuthMessageId ?? crypto.randomUUID.bind(crypto);
        this.authInboxHandler = new AuthInboxHandler({
            mutationService: dependencies.authMutationService,
            credentialIssuer: dependencies.credentialIssuer,
            transactionWriter: handlerRuntime.transactionWriter,
            nowEpochMs: this.authFactNowEpochMs,
            wakeQueue: config.wakeOwningQueue
        });
        for (const type of AUTH_TYPES) {
            this.handlers.registerHandler({
                type,
                decodeCommand: decodeAuthMutationIntent,
                encodeResult: (result) => encodeAppInboxResult(result, 'Auth AppInbox result'),
                writeQueuedCommand: async (command, context) =>
                    await this.authInboxHandler.writeQueuedAuthMutation(command, context)
            });
        }
        this.handlers.assertRegistrationComplete(AUTH_TYPES);
    }

    async registerUser(
        input:
            & AppAuthInboxService.RequestIdentity
            & Readonly<{
                request: RegisterRequest;
                staticClients?: readonly LoginClientData[];
            }>
    ): Promise<Either<AppInboxFailure, RegisterResponse>> {
        const normalizedUsername = normalizeAuthUsername(input.request.username);
        const reserved = await this.reserveAuthIntent(
            {
                type: AppInboxType.AUTH_USER_REGISTER,
                requestId: input.requestId,
                traceId: input.traceId,
                contextId: toAuthUsernameContextId('register-user', normalizedUsername),
                senderId: normalizedUsername
            },
            async () => {
                const registration = await this.passwordDerivationAdmission.admit(() =>
                    prepareAuthUserRegistrationVerifier(
                        input.request,
                        {
                            passwordSaltSeed: `auth-registration:${input.requestId}:${normalizedUsername}`
                        },
                        input.staticClients
                    )
                );
                return {
                    version: 1,
                    kind: 'register-user',
                    requestId: input.requestId,
                    registration
                };
            },
            async (intent) =>
                intent.kind === 'register-user' &&
                intent.registration.normalizedUsername === normalizedUsername &&
                intent.registration.username === input.request.username.trim() &&
                intent.registration.displayName ===
                    readRegistrationDisplayName(input.request.displayName) &&
                (await this.passwordDerivationAdmission.admit(() =>
                    verifyAuthUserPassword(input.request.password, intent.registration)
                ))
        );
        if (reserved.left !== undefined) {
            return Either.ofLeft(reserved.left);
        }
        return await this.waitForReservedAuthIntent(
            requireReservedIntent(reserved, 'register-user')
        );
    }

    /** Derives the replacement verifier from the password a login just verified against `verifiedUser`. */
    async upgradeUserVerifier(
        input:
            & AppAuthInboxService.RequestIdentity
            & Readonly<{
                password: string;
                verifiedUser: RuntimeStateEntryValue<PersistedAuthUser>;
            }>
    ): Promise<Either<AppInboxFailure, AuthUserVerifierUpgradeResponse>> {
        const expected = {
            clientId: input.verifiedUser.value.clientId,
            normalizedUsername: input.verifiedUser.value.normalizedUsername,
            userRevision: input.verifiedUser.entry.revision,
            passwordHash: input.verifiedUser.value.passwordHash
        };
        const reserved = await this.reserveAuthIntent(
            {
                type: AppInboxType.AUTH_USER_VERIFIER_UPGRADE,
                requestId: input.requestId,
                traceId: input.traceId,
                contextId: toAuthUsernameContextId('upgrade-user-verifier', expected.normalizedUsername),
                senderId: expected.clientId
            },
            async () => ({
                version: 1,
                kind: 'upgrade-user-verifier',
                requestId: input.requestId,
                expected,
                verifier: await this.passwordDerivationAdmission.admit(() =>
                    createAuthPasswordVerifier(input.password, createRandomAuthPasswordSalt())
                )
            }),
            (intent) =>
                intent.kind === 'upgrade-user-verifier' &&
                intent.expected.clientId === expected.clientId &&
                intent.expected.normalizedUsername === expected.normalizedUsername &&
                intent.expected.userRevision === expected.userRevision &&
                intent.expected.passwordHash === expected.passwordHash
        );
        if (reserved.left !== undefined) {
            return Either.ofLeft(reserved.left);
        }
        return await this.waitForReservedAuthIntent(
            requireReservedIntent(reserved, 'upgrade-user-verifier')
        );
    }

    async issueSession(
        input:
            & AppAuthInboxService.RequestIdentity
            & Readonly<{
                clientId: string;
                username: string;
                ttlMs: number;
                authority: AuthSessionAuthority;
            }>
    ): Promise<Either<AppInboxFailure, LoginResponse>> {
        const reserved = await this.reserveAuthIntent(
            {
                type: AppInboxType.AUTH_SESSION_ISSUE,
                requestId: input.requestId,
                traceId: input.traceId,
                contextId: toAuthUsernameContextId('issue-session', input.authority.normalizedUsername),
                senderId: input.clientId
            },
            async () => ({
                version: 1,
                kind: 'issue-session',
                requestId: input.requestId,
                authority: input.authority,
                clientId: input.clientId,
                username: input.username,
                ttlMs: input.ttlMs
            }),
            (intent) =>
                intent.kind === 'issue-session' &&
                intent.clientId === input.clientId &&
                intent.username === input.username &&
                intent.authority.kind === input.authority.kind &&
                intent.authority.clientId === input.authority.clientId &&
                intent.authority.normalizedUsername === input.authority.normalizedUsername &&
                (intent.authority.kind !== 'registered-user' ||
                    input.authority.kind !== 'registered-user' ||
                    intent.authority.userRevision === input.authority.userRevision) &&
                intent.ttlMs === input.ttlMs
        );
        if (reserved.left !== undefined) {
            return Either.ofLeft(reserved.left);
        }
        return await this.waitForReservedAuthIntent(
            requireReservedIntent(reserved, 'issue-session')
        );
    }

    async logoutSession(
        input: AppAuthInboxService.RequestIdentity & Readonly<{ session: IssuedAuthSession; }>
    ): Promise<Either<AppInboxFailure, LogoutResponse>> {
        const reserved = await this.reserveAuthIntent(
            {
                type: AppInboxType.AUTH_SESSION_LOGOUT,
                requestId: input.requestId,
                traceId: input.traceId,
                contextId: toAuthSessionContextId(input.session.clientId, input.session.sessionId),
                senderId: input.session.clientId
            },
            async () => ({
                version: 1,
                kind: 'logout-session',
                requestId: input.requestId,
                expected: await toIntentSession(input.session)
            }),
            async (intent) =>
                intent.kind === 'logout-session' &&
                intent.expected.clientId === input.session.clientId &&
                intent.expected.sessionId === input.session.sessionId &&
                constantTimeAuthDigestEqual(
                    intent.expected.accessTokenDigest,
                    await hashAuthSecret(input.session.accessToken)
                )
        );
        if (reserved.left !== undefined) {
            return Either.ofLeft(reserved.left);
        }
        return await this.waitForReservedAuthIntent(
            requireReservedIntent(reserved, 'logout-session')
        );
    }

    async replayLogoutSessionWithCredentialProof(
        input: Readonly<{
            requestId: string;
            traceId: string;
            clientId: string;
            sessionId: string;
            accessToken: string;
        }>
    ): Promise<Either<AppInboxFailure, LogoutResponse> | null> {
        const presentedDigest = await hashAuthSecret(input.accessToken);
        const entry = await this.authInboxRepository.findByKey(toAppQueueKey({
            topicId: AppInboxType.AUTH_SESSION_LOGOUT,
            resourceId: input.requestId,
            contextId: toAuthSessionContextId(input.clientId, input.sessionId)
        }));
        const intent = entry === null ? null : readAuthReplayIntent(entry, AppInboxType.AUTH_SESSION_LOGOUT);
        const proofMatches = constantTimeAuthDigestEqual(
            presentedDigest,
            intent?.kind === 'logout-session' ? intent.expected.accessTokenDigest : '0'.repeat(43)
        );
        if (
            entry === null ||
            !proofMatches ||
            intent?.kind !== 'logout-session' ||
            intent.expected.clientId !== input.clientId
        ) {
            return null;
        }
        return await this.waitForReservedAuthIntent(toObservedAuthIntent(intent, entry, input.traceId));
    }

    async issueWebSocketTicket(
        input:
            & AppAuthInboxService.RequestIdentity
            & Readonly<{
                session: IssuedAuthSession;
                ttlMs: number;
            }>
    ): Promise<Either<AppInboxFailure, WebSocketTicketResponse>> {
        const reserved = await this.reserveAuthIntent(
            {
                type: AppInboxType.AUTH_WS_TICKET_ISSUE,
                requestId: input.requestId,
                traceId: input.traceId,
                contextId: toAuthSessionContextId(input.session.clientId, input.session.sessionId),
                senderId: input.session.clientId
            },
            async () => ({
                version: 1,
                kind: 'issue-ws-ticket',
                requestId: input.requestId,
                authority: await toIntentSession(input.session),
                ttlMs: input.ttlMs
            }),
            async (intent) =>
                intent.kind === 'issue-ws-ticket' &&
                intent.authority.clientId === input.session.clientId &&
                intent.authority.sessionId === input.session.sessionId &&
                intent.ttlMs === input.ttlMs &&
                constantTimeAuthDigestEqual(
                    intent.authority.accessTokenDigest,
                    await hashAuthSecret(input.session.accessToken)
                )
        );
        if (reserved.left !== undefined) {
            return Either.ofLeft(reserved.left);
        }
        return await this.waitForReservedAuthIntent(
            requireReservedIntent(reserved, 'issue-ws-ticket')
        );
    }

    async issueAgentSessionTickets(
        input:
            & AppAuthInboxService.RequestIdentity
            & Readonly<{
                session: IssuedAuthSession;
                ticketTtlMs: number;
                agents: readonly Readonly<{ agentId: string; }>[];
            }>
    ): Promise<Either<AppInboxFailure, AgentSessionTicketResponse>> {
        const reserved = await this.reserveAuthIntent(
            {
                type: AppInboxType.AUTH_AGENT_SESSION_TICKETS_ISSUE,
                requestId: input.requestId,
                traceId: input.traceId,
                contextId: toAuthSessionContextId(input.session.clientId, input.session.sessionId),
                senderId: input.session.clientId
            },
            async () => ({
                version: 1,
                kind: 'issue-agent-tickets',
                requestId: input.requestId,
                authority: await toIntentSession(input.session),
                ticketTtlMs: input.ticketTtlMs,
                agentIds: input.agents.map((agent) => agent.agentId)
            }),
            async (intent) =>
                intent.kind === 'issue-agent-tickets' &&
                intent.agentIds.join('\u0000') ===
                    input.agents.map((agent) => agent.agentId).join('\u0000') &&
                intent.ticketTtlMs === input.ticketTtlMs &&
                constantTimeAuthDigestEqual(
                    intent.authority.accessTokenDigest,
                    await hashAuthSecret(input.session.accessToken)
                )
        );
        if (reserved.left !== undefined) {
            return Either.ofLeft(reserved.left);
        }
        return await this.waitForReservedAuthIntent(
            requireReservedIntent(reserved, 'issue-agent-tickets')
        );
    }

    async consumeAgentSessionTicket(
        input: AppAuthInboxService.RequestIdentity & Readonly<{ ticket: string; }>
    ): Promise<Either<AppInboxFailure, AuthSession>> {
        const ticketDigest = await hashAuthSecret(input.ticket);
        const entry = await this.authInboxRepository.findByKey(toAppQueueKey({
            topicId: AppInboxType.AUTH_AGENT_SESSION_TICKET_CONSUME,
            resourceId: input.requestId,
            contextId: toAuthCredentialContextId(ticketDigest)
        }));
        const intent = entry === null
            ? null
            : readAuthReplayIntent(entry, AppInboxType.AUTH_AGENT_SESSION_TICKET_CONSUME);
        if (
            entry !== null && intent?.kind === 'consume-agent-ticket' &&
            constantTimeAuthDigestEqual(ticketDigest, intent.ticketDigest)
        ) {
            return await this.waitForReservedAuthIntent(toObservedAuthIntent(intent, entry, input.traceId));
        }
        const reserved = await this.reserveAuthIntent(
            {
                type: AppInboxType.AUTH_AGENT_SESSION_TICKET_CONSUME,
                requestId: input.requestId,
                traceId: input.traceId,
                contextId: toAuthCredentialContextId(ticketDigest),
                senderId: ticketDigest
            },
            async () => ({
                version: 1,
                kind: 'consume-agent-ticket',
                requestId: input.requestId,
                ticketDigest
            }),
            (intent) => intent.kind === 'consume-agent-ticket' && intent.ticketDigest === ticketDigest
        );
        if (reserved.left !== undefined) {
            return Either.ofLeft(reserved.left);
        }
        return await this.waitForReservedAuthIntent(
            requireReservedIntent(reserved, 'consume-agent-ticket')
        );
    }

    /** Blocks an account, which also ends its sessions, or opens it again. */
    async setAccountAccess(
        input:
            & AppAuthInboxService.RequestIdentity
            & Readonly<{
                administrator: IssuedAuthSession;
                target: AuthAccountTarget;
                status: AuthUserStatus;
            }>
    ): Promise<Either<AppInboxFailure, AdminAccountAccessResponse>> {
        const { administrator, target, status } = input;
        const reserved = await this.reserveAuthIntent(
            {
                type: AppInboxType.AUTH_ACCOUNT_ACCESS_SET,
                requestId: input.requestId,
                traceId: input.traceId,
                contextId: toAuthAccountTargetContextId('set-account-access', target),
                senderId: administrator.clientId
            },
            async () => ({
                version: 1,
                kind: 'set-account-access',
                requestId: input.requestId,
                administrator: await toIntentSession(administrator),
                target,
                status
            }),
            (intent) =>
                intent.kind === 'set-account-access' &&
                intent.administrator.clientId === administrator.clientId &&
                toAuthIntentContextId(intent) === toAuthAccountTargetContextId('set-account-access', target) &&
                intent.status === status
        );
        if (reserved.left !== undefined) {
            return Either.ofLeft(reserved.left);
        }
        return await this.waitForReservedAuthIntent(
            requireReservedIntent(reserved, 'set-account-access')
        );
    }

    /** Replaces the caller's own password, proved by the current one, and ends the account's other sessions. */
    async changePassword(
        input:
            & AppAuthInboxService.RequestIdentity
            & Readonly<{
                session: IssuedAuthSession;
                currentPassword: string;
                newPassword: string;
            }>
    ): Promise<Either<AppInboxFailure, PasswordReplacedResponse>> {
        validatePassword(input.newPassword);
        const { clientId, sessionId } = input.session;
        const reserved = await this.reserveAuthIntent(
            {
                type: AppInboxType.AUTH_PASSWORD_CHANGE,
                requestId: input.requestId,
                traceId: input.traceId,
                contextId: toAuthSessionContextId(clientId, sessionId),
                senderId: clientId
            },
            async () => ({
                version: 1,
                kind: 'change-password',
                requestId: input.requestId,
                session: await toIntentSession(input.session),
                provedPasswordHash: await this.proveCurrentPassword(clientId, input.currentPassword),
                verifier: await this.createPasswordVerifier(input.newPassword)
            }),
            async (intent) =>
                intent.kind === 'change-password' &&
                intent.session.clientId === clientId &&
                await this.verifyPassword(input.newPassword, intent.verifier)
        );
        if (reserved.left !== undefined) {
            return Either.ofLeft(reserved.left);
        }
        return await this.waitForReservedAuthIntent(requireReservedIntent(reserved, 'change-password'));
    }

    /** Gives an administrator a one-time code with which the player sets a new password. */
    async issuePasswordReset(
        input:
            & AppAuthInboxService.RequestIdentity
            & Readonly<{ administrator: IssuedAuthSession; target: AuthAccountTarget; }>
    ): Promise<Either<AppInboxFailure, AdminPasswordResetResponse>> {
        const { administrator, target } = input;
        const contextId = toAuthAccountTargetContextId('issue-password-reset', target);
        const reserved = await this.reserveAuthIntent(
            {
                type: AppInboxType.AUTH_PASSWORD_RESET_ISSUE,
                requestId: input.requestId,
                traceId: input.traceId,
                contextId,
                senderId: administrator.clientId
            },
            async () => ({
                version: 1,
                kind: 'issue-password-reset',
                requestId: input.requestId,
                administrator: await toIntentSession(administrator),
                target,
                ttlMs: PASSWORD_RESET_CODE_TTL_MS
            }),
            (intent) =>
                intent.kind === 'issue-password-reset' &&
                intent.administrator.clientId === administrator.clientId &&
                toAuthIntentContextId(intent) === contextId
        );
        if (reserved.left !== undefined) {
            return Either.ofLeft(reserved.left);
        }
        return await this.waitForReservedAuthIntent(requireReservedIntent(reserved, 'issue-password-reset'));
    }

    /** Sets a new password with an administrator's code, and ends every session of the account. */
    async resetPassword(
        input: AppAuthInboxService.RequestIdentity & ResetPasswordRequest
    ): Promise<Either<AppInboxFailure, PasswordReplacedResponse>> {
        validatePassword(input.newPassword);
        const normalizedUsername = normalizeAuthUsername(input.username);
        const codeDigest = await hashPasswordResetCode(input.code);
        const reserved = await this.reserveAuthIntent(
            {
                type: AppInboxType.AUTH_PASSWORD_RESET,
                requestId: input.requestId,
                traceId: input.traceId,
                contextId: toAuthUsernameContextId('reset-password', normalizedUsername),
                senderId: normalizedUsername
            },
            async () => {
                await this.provePasswordResetCode(normalizedUsername, codeDigest);
                return {
                    version: 1,
                    kind: 'reset-password',
                    requestId: input.requestId,
                    normalizedUsername,
                    codeDigest,
                    verifier: await this.createPasswordVerifier(input.newPassword)
                };
            },
            async (intent) =>
                intent.kind === 'reset-password' &&
                constantTimeAuthDigestEqual(intent.codeDigest, codeDigest) &&
                await this.verifyPassword(input.newPassword, intent.verifier)
        );
        if (reserved.left !== undefined) {
            return Either.ofLeft(reserved.left);
        }
        return await this.waitForReservedAuthIntent(requireReservedIntent(reserved, 'reset-password'));
    }

    /** Before a password is derived and before anything is queued; the transaction's own check decides. */
    private async provePasswordResetCode(normalizedUsername: string, codeDigest: string): Promise<void> {
        const { users } = this.authMutationService;
        const clientId = (await users.findByNormalizedUsername(normalizedUsername))?.clientId;
        const reset = clientId === undefined ? undefined : (await users.readPasswordResetEntry(clientId)).value?.value;
        if (!isPasswordResetAccepted(reset, { codeDigest, atEpochMs: this.authFactNowEpochMs() })) {
            throw new AuthMutationRejectedError(PASSWORD_RESET_CODE_REFUSAL, 403);
        }
    }

    private async proveCurrentPassword(clientId: string, currentPassword: string): Promise<string> {
        const user = await this.authMutationService.users.findByClientId(clientId);
        if (user === undefined) {
            throw new AuthMutationRejectedError(NO_PASSWORD_REFUSAL);
        }
        if (!await this.verifyPassword(currentPassword, user)) {
            throw new AuthMutationRejectedError('The current password is not right', 403);
        }
        return user.passwordHash;
    }

    private async verifyPassword(password: string, verifier: AuthPasswordVerifier): Promise<boolean> {
        return await this.passwordDerivationAdmission.admit(() => verifyAuthUserPassword(password, verifier));
    }

    private async createPasswordVerifier(password: string): Promise<AuthPasswordVerifier> {
        return await this.passwordDerivationAdmission.admit(() =>
            createAuthPasswordVerifier(password, createRandomAuthPasswordSalt())
        );
    }

    private async waitForReservedAuthIntent(
        reserved: ReservedAuthIntent<RegisterAuthUserIntent>
    ): Promise<Either<AppInboxFailure, RegisterResponse>>;
    private async waitForReservedAuthIntent(
        reserved: ReservedAuthIntent<UpgradeAuthUserVerifierIntent>
    ): Promise<Either<AppInboxFailure, AuthUserVerifierUpgradeResponse>>;
    private async waitForReservedAuthIntent(
        reserved: ReservedAuthIntent<IssueAuthSessionIntent>
    ): Promise<Either<AppInboxFailure, LoginResponse>>;
    private async waitForReservedAuthIntent(
        reserved: ReservedAuthIntent<LogoutAuthSessionIntent>
    ): Promise<Either<AppInboxFailure, LogoutResponse>>;
    private async waitForReservedAuthIntent(
        reserved: ReservedAuthIntent<IssueAuthWsTicketIntent>
    ): Promise<Either<AppInboxFailure, WebSocketTicketResponse>>;
    private async waitForReservedAuthIntent(
        reserved: ReservedAuthIntent<IssueAuthAgentTicketsIntent>
    ): Promise<Either<AppInboxFailure, AgentSessionTicketResponse>>;
    private async waitForReservedAuthIntent(
        reserved: ReservedAuthIntent<ConsumeAuthAgentTicketIntent>
    ): Promise<Either<AppInboxFailure, AuthSession>>;
    private async waitForReservedAuthIntent(
        reserved: ReservedAuthIntent<SetAuthAccountAccessIntent>
    ): Promise<Either<AppInboxFailure, AdminAccountAccessResponse>>;
    private async waitForReservedAuthIntent(
        reserved: ReservedAuthIntent<IssueAuthPasswordResetIntent>
    ): Promise<Either<AppInboxFailure, AdminPasswordResetResponse>>;
    private async waitForReservedAuthIntent(
        reserved: ReservedAuthIntent<ChangeAuthPasswordIntent | ResetAuthPasswordIntent>
    ): Promise<Either<AppInboxFailure, PasswordReplacedResponse>>;
    private async waitForReservedAuthIntent(
        reserved: ReservedAuthIntent<AuthMutationIntent>
    ): Promise<Either<AppInboxFailure, AuthMutationPublicResult>> {
        let persisted: Either<AppInboxFailure, AuthMutationResult>;
        try {
            persisted = await this.resultWaiter.waitForResult<AuthMutationResult>(
                reserved.reservation,
                decodeAuthMutationResult
            );
        }
        catch (error) {
            return Either.ofLeft(toAuthBoundaryFailure(classifyAppInboxError(error), toError(error)));
        }
        if (persisted.left !== undefined) {
            return Either.ofLeft(persisted.left);
        }
        if (persisted.right === undefined) {
            throw new Error('Auth AppInbox result is missing');
        }
        return Either.ofRight(
            await toAuthMutationPublicResult(reserved.intent, persisted.right, this.credentialIssuer)
        );
    }

    private async reserveAuthIntent<I extends AuthMutationIntent>(
        reservation: AuthCommandReservation,
        materialize: () => Promise<I>,
        matches: (intent: AuthMutationIntent) => boolean | Promise<boolean>
    ): Promise<Either<AppInboxFailure, ReservedAuthIntent<I>>> {
        try {
            const observedAtMs = this.authFactNowEpochMs();
            const placeholder = toAuthInboxEntry({
                type: reservation.type,
                topicId: reservation.type,
                resourceId: reservation.requestId,
                contextId: reservation.contextId,
                senderId: reservation.senderId,
                data: null
            }, { observedAtMs, messageId: this.newAuthMessageId(), traceId: reservation.traceId });
            const existing = await this.authInboxRepository.findByKey(placeholder.key);
            const reserved = existing !== null && existing.audit.expiryTs.epochMilliseconds > observedAtMs
                ? { entry: existing, ownCandidate: false }
                : await this.writeMaterializedAuthIntent(
                    placeholder,
                    { observedAtMs, traceId: reservation.traceId },
                    materialize
                );
            const intent = readAuthReplayIntent(reserved.entry, reservation.type);
            if (!intent || (!reserved.ownCandidate && !(await matches(intent)))) {
                throw new AppInboxIdempotencyConflictError(
                    reservation.requestId,
                    'existing-auth-command',
                    'received-auth-intent'
                );
            }
            return Either.ofRight({
                intent: intent as I,
                reservation: {
                    enqueue: toAuthIntentEnqueue(intent),
                    key: reserved.entry.key,
                    traceId: reservation.traceId,
                    winner: reserved.ownCandidate
                }
            });
        }
        catch (error) {
            const classification = classifyAppInboxError(error);
            const failure = toError(error);
            reportRefusedAuthReservation(reservation, classification, failure);
            return Either.ofLeft(toAuthBoundaryFailure(classification, failure));
        }
    }

    /** The candidate carries the placeholder's trace, so one reservation keeps one trace. */
    private async writeMaterializedAuthIntent(
        placeholder: ResourceEntry,
        facts: Omit<AuthInboxEntryFacts, 'messageId'>,
        materialize: () => Promise<AuthMutationIntent>
    ): Promise<AuthIntentReservation> {
        const candidate = toAuthInboxEntry(toAuthIntentEnqueue(decodeAuthMutationIntent(await materialize())), {
            ...facts,
            messageId: this.newAuthMessageId()
        });
        const entry = await this.authInboxRepository.writeMaterializedIfAbsentOrReplaceExpired(
            placeholder,
            async () => candidate
        );
        return { entry, ownCandidate: entry.resource === candidate.resource };
    }
}

/** No queue logs a command whose row was never written, so its boundary does, by type, request id and codes. */
function reportRefusedAuthReservation(
    { type, requestId }: AuthCommandReservation,
    classification: AppInboxErrorClassification,
    error: Error
): void {
    if (classification.kind === 'terminal' && classification.queueFailure === 'operational') {
        console.error(`Auth command ${type} ${requestId} failed before its row was written`, {
            code: classification.code,
            errorCode: toAppInboxErrorCode(error)
        });
    }
}

function toAuthBoundaryFailure(
    classification: AppInboxErrorClassification,
    error: Error
): AppInboxFailure {
    if (classification.kind === 'terminal') {
        return classification.result;
    }
    return isPostgresServerFailure(error)
        ? { ...toUnavailableAppInboxFailure(), message: 'The service is temporarily unavailable' }
        : toUnexpectedAppInboxFailure();
}

interface AuthCommandReservation {
    readonly type: AppInboxType;
    readonly requestId: string;
    readonly traceId: string;
    readonly contextId: string;
    readonly senderId: string;
}

interface AuthIntentReservation {
    readonly entry: ResourceEntry;
    readonly ownCandidate: boolean;
}

interface ReservedAuthIntent<I extends AuthMutationIntent> {
    readonly intent: I;
    readonly reservation: AppInboxResultWaiter.Wait;
}

/** A replay that finds its intent still NEW wakes the queue as its reserver did, in case that waiter is gone. */
function toObservedAuthIntent<I extends AuthMutationIntent>(
    intent: I,
    entry: ResourceEntry,
    traceId: string
): ReservedAuthIntent<I> {
    return {
        intent,
        reservation: {
            enqueue: toAuthIntentEnqueue(intent),
            key: entry.key,
            traceId,
            winner: entry.status === EntityStatus.NEW
        }
    };
}

function toAuthIntentEnqueue(intent: AuthMutationIntent): AppInboxEnqueue {
    return {
        type: toAuthAppInboxType(intent),
        topicId: toAuthAppInboxType(intent),
        resourceId: intent.requestId,
        contextId: toAuthIntentContextId(intent),
        senderId: toAuthIntentSenderId(intent),
        data: encodeAppInboxCommand(intent, 'Auth AppInbox command')
    };
}

interface AuthInboxEntryFacts {
    readonly observedAtMs: number;
    readonly messageId: string;
    readonly traceId: string;
}

function toAuthInboxEntry(enqueue: AppInboxEnqueue, facts: AuthInboxEntryFacts): ResourceEntry {
    if (!enqueue.topicId || !enqueue.contextId || !enqueue.resourceId) {
        throw new TypeError('Auth AppInbox queue identity is incomplete');
    }
    const key = toAppQueueKey({
        topicId: enqueue.topicId,
        contextId: enqueue.contextId,
        resourceId: enqueue.resourceId
    });
    const createdBy = toAppQueueCreatedBy('auth-fact-reservation');
    const message = toStorableAppInboxMessage({
        id: {
            v: AL_MESSAGE_ENVELOPE_VERSION,
            msgId: facts.messageId,
            ts: facts.observedAtMs,
            senderId: createdBy,
            traceId: facts.traceId
        },
        route: newALRoute(key.topicId, key.contextId, key.resourceId),
        payload: { typeId: enqueue.type, contentType: 'application/json', resource: JSON.stringify(enqueue) },
        audit: { createdBy, createdTs: facts.observedAtMs }
    });
    const createdTs = Temporal.Instant.fromEpochMilliseconds(facts.observedAtMs).toZonedDateTimeISO('UTC')
        .toPlainDateTime();
    return {
        key,
        resource: JSON.stringify(message),
        typeId: 'APP_INBOX',
        audit: { date: createdTs.toPlainTime(), createdBy, createdTs, expiryTs: NEVER_EXPIRE_TS },
        status: EntityStatus.NEW,
        dequeueAudit: { attempts: 0 },
        db: undefined
    };
}

function requireReservedIntent<K extends AuthMutationIntent['kind']>(
    reserved: Either<AppInboxFailure, ReservedAuthIntent<AuthMutationIntent>>,
    kind: K
): ReservedAuthIntent<Extract<AuthMutationIntent, { kind: K; }>> {
    if (reserved.right?.intent.kind !== kind) {
        throw new Error(`Reserved auth intent kind differs: ${kind}`);
    }
    return reserved.right as ReservedAuthIntent<Extract<AuthMutationIntent, { kind: K; }>>;
}

async function toIntentSession(session: IssuedAuthSession): Promise<PersistedAuthSession> {
    return {
        clientId: session.clientId,
        username: session.username,
        sessionId: session.sessionId,
        accessTokenDigest: await hashAuthSecret(session.accessToken),
        issuedAtEpochMs: session.issuedAtEpochMs,
        expiresAtEpochMs: session.expiresAtEpochMs
    };
}

function readRegistrationDisplayName(displayName: string | undefined): string | null {
    return displayName?.trim() || null;
}

function readAuthReplayIntent(
    entry: ResourceEntry,
    operation: AppInboxType
): AuthMutationIntent | null {
    const validation = validateAppInboxCommandIdentity(entry);
    if (!validation.valid || validation.identity.operation !== operation) {
        return null;
    }
    try {
        const intent = decodeAuthMutationIntent(validation.command.data);
        const expectedKey = toAppQueueKey({
            topicId: toAuthAppInboxType(intent),
            resourceId: intent.requestId,
            contextId: toAuthIntentContextId(intent)
        });
        return expectedKey.topicId === entry.key.topicId &&
                expectedKey.resourceId === entry.key.resourceId &&
                expectedKey.contextId === entry.key.contextId
            ? intent
            : null;
    }
    catch {
        return null;
    }
}
