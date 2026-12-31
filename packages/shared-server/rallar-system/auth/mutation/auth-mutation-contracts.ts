import type { AdminAccountAccessResponse } from '@shared/api/admin-moderation/admin-account-access.ts';
import type { AdminPasswordResetResponse } from '@shared/api/admin-moderation/admin-password-reset.ts';
import type {
    AgentSessionTicketResponse,
    AuthSession,
    LoginResponse,
    LogoutResponse,
    PasswordReplacedResponse,
    RegisterResponse,
    WebSocketTicketResponse
} from '@shared/api/api-config.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import type { RuntimeStateEntryValue } from '../../../runtime-state/runtime-state-json-store.ts';
import type { RuntimeStateEntry } from '../../../runtime-state/runtime-state-repository.ts';
import type { AppOutboxInsert } from '../../app-outbox/app-outbox-insert.ts';
import type { AuthPasswordVerifier } from '../credentials/auth-password-verifier.ts';
import type { PreparedAuthUserRegistration } from '../login/prepare-auth-user-registration.ts';
import type { IssuedAuthSession } from '../persistence/auth-session-types.ts';
import type { PersistedAccountSessionFence } from '../persistence/persisted-account-session-fence.ts';
import type { PersistedAuthSession } from '../persistence/persisted-auth-session.ts';
import type { PersistedAgentSessionTicket, PersistedWebSocketTicket } from '../persistence/persisted-auth-ticket.ts';
import type { AuthUserStatus, PersistedAuthUser } from '../persistence/persisted-auth-user.ts';
import type { PersistedPasswordReset } from '../persistence/persisted-password-reset.ts';

interface CommandBase {
    readonly version: 1;
    readonly requestId: string;
    readonly capturedAtEpochMs: number;
}

interface IntentBase {
    readonly version: 1;
    readonly requestId: string;
}

export type AuthSessionAuthority =
    | Readonly<{
        kind: 'registered-user';
        clientId: string;
        normalizedUsername: string;
        userRevision: number;
    }>
    | Readonly<{
        kind: 'static-client';
        clientId: string;
        normalizedUsername: string;
    }>;

/** The stored verifier a login's password just verified against, which an upgrade may replace. */
export interface AuthUserVerifierUpgradeExpected {
    readonly clientId: string;
    readonly normalizedUsername: string;
    readonly userRevision: number;
    readonly passwordHash: string;
}

/** The account an administrator names: by the name it signs in with, or by its client id. */
export type AuthAccountTarget =
    | Readonly<{ kind: 'username'; normalizedUsername: string; }>
    | Readonly<{ kind: 'client-id'; clientId: string; }>;

export type RegisterAuthUserIntent =
    & IntentBase
    & Readonly<{
        kind: 'register-user';
        registration: PreparedAuthUserRegistration;
    }>;

export type IssueAuthSessionIntent =
    & IntentBase
    & Readonly<{
        kind: 'issue-session';
        authority: AuthSessionAuthority;
        clientId: string;
        username: string;
        ttlMs: number;
    }>;

export type LogoutAuthSessionIntent =
    & IntentBase
    & Readonly<{
        kind: 'logout-session';
        expected: PersistedAuthSession;
    }>;

export type IssueAuthWsTicketIntent =
    & IntentBase
    & Readonly<{
        kind: 'issue-ws-ticket';
        authority: PersistedAuthSession;
        ttlMs: number;
    }>;

export type IssueAuthAgentTicketsIntent =
    & IntentBase
    & Readonly<{
        kind: 'issue-agent-tickets';
        authority: PersistedAuthSession;
        ticketTtlMs: number;
        agentIds: readonly string[];
    }>;

export type ConsumeAuthAgentTicketIntent =
    & IntentBase
    & Readonly<{
        kind: 'consume-agent-ticket';
        ticketDigest: string;
    }>;

export type UpgradeAuthUserVerifierIntent =
    & IntentBase
    & Readonly<{
        kind: 'upgrade-user-verifier';
        expected: AuthUserVerifierUpgradeExpected;
        verifier: AuthPasswordVerifier;
    }>;

export type SetAuthAccountAccessIntent =
    & IntentBase
    & Readonly<{
        kind: 'set-account-access';
        administrator: PersistedAuthSession;
        target: AuthAccountTarget;
        status: AuthUserStatus;
    }>;

interface ChangeAuthPassword {
    readonly kind: 'change-password';
    readonly session: PersistedAuthSession;
    /** The stored hash that the current password was proved against. */
    readonly provedPasswordHash: string;
    readonly verifier: AuthPasswordVerifier;
}

export type ChangeAuthPasswordIntent = IntentBase & ChangeAuthPassword;

interface ResetAuthPassword {
    readonly kind: 'reset-password';
    readonly normalizedUsername: string;
    readonly codeDigest: string;
    readonly verifier: AuthPasswordVerifier;
}

export type ResetAuthPasswordIntent = IntentBase & ResetAuthPassword;

export type IssueAuthPasswordResetIntent =
    & IntentBase
    & Readonly<{
        kind: 'issue-password-reset';
        administrator: PersistedAuthSession;
        target: AuthAccountTarget;
        ttlMs: number;
    }>;

export type AuthMutationIntent =
    | RegisterAuthUserIntent
    | UpgradeAuthUserVerifierIntent
    | IssueAuthSessionIntent
    | LogoutAuthSessionIntent
    | IssueAuthWsTicketIntent
    | IssueAuthAgentTicketsIntent
    | ConsumeAuthAgentTicketIntent
    | SetAuthAccountAccessIntent
    | ChangeAuthPasswordIntent
    | IssueAuthPasswordResetIntent
    | ResetAuthPasswordIntent;

export type RegisterAuthUserCommand =
    & CommandBase
    & Readonly<{
        kind: 'register-user';
        user: PersistedAuthUser;
    }>;

export type IssueAuthSessionCommand =
    & CommandBase
    & Readonly<{
        kind: 'issue-session';
        authority: AuthSessionAuthority;
        session: PersistedAuthSession;
    }>;

export type LogoutAuthSessionCommand =
    & CommandBase
    & Readonly<{
        kind: 'logout-session';
        expected: PersistedAuthSession;
    }>;

export type IssueAuthWsTicketCommand =
    & CommandBase
    & Readonly<{
        kind: 'issue-ws-ticket';
        ticketRecord: PersistedWebSocketTicket;
    }>;

export type IssueAuthAgentTicketsCommand =
    & CommandBase
    & Readonly<{
        kind: 'issue-agent-tickets';
        authority: PersistedAuthSession;
        tickets: readonly Readonly<{
            agentId: string;
            sessionId: string;
            accessTokenDigest: string;
            ticketDigest: string;
            clientId: string;
            username: string;
            issuedAtEpochMs: number;
            sessionExpiresAtEpochMs: number;
            ticketExpiresAtEpochMs: number;
        }>[];
    }>;

export type ConsumeAuthAgentTicketCommand =
    & CommandBase
    & Readonly<{
        kind: 'consume-agent-ticket';
        ticketDigest: string;
    }>;

export type UpgradeAuthUserVerifierCommand =
    & CommandBase
    & Readonly<{
        kind: 'upgrade-user-verifier';
        expected: AuthUserVerifierUpgradeExpected;
        verifier: AuthPasswordVerifier;
    }>;

export type SetAuthAccountAccessCommand =
    & CommandBase
    & Readonly<{
        kind: 'set-account-access';
        administrator: PersistedAuthSession;
        target: AuthAccountTarget;
        status: AuthUserStatus;
    }>;

export type ChangeAuthPasswordCommand = CommandBase & ChangeAuthPassword;

export type ResetAuthPasswordCommand = CommandBase & ResetAuthPassword;

export type IssueAuthPasswordResetCommand =
    & CommandBase
    & Readonly<{
        kind: 'issue-password-reset';
        administrator: PersistedAuthSession;
        target: AuthAccountTarget;
        codeDigest: string;
        expiresAtEpochMs: number;
    }>;

export type AuthMutationCommand =
    | RegisterAuthUserCommand
    | UpgradeAuthUserVerifierCommand
    | IssueAuthSessionCommand
    | LogoutAuthSessionCommand
    | IssueAuthWsTicketCommand
    | IssueAuthAgentTicketsCommand
    | ConsumeAuthAgentTicketCommand
    | SetAuthAccountAccessCommand
    | ChangeAuthPasswordCommand
    | IssueAuthPasswordResetCommand
    | ResetAuthPasswordCommand;

/** `passwordHash` is the verifier this request proposed; a caller checks the stored row carries it. */
export interface AuthUserVerifierUpgradeResponse {
    readonly outcome: AuthUserVerifierUpgradeOutcome;
    readonly passwordHash: string;
}

export type AuthUserVerifierUpgradeOutcome = 'upgraded' | 'superseded';

export type AuthMutationPublicResult =
    | AdminAccountAccessResponse
    | AdminPasswordResetResponse
    | PasswordReplacedResponse
    | RegisterResponse
    | AuthUserVerifierUpgradeResponse
    | LoginResponse
    | LogoutResponse
    | WebSocketTicketResponse
    | IssuedAuthSession
    | AgentSessionTicketResponse
    | AuthSession;

interface AuthMutationResultIdentity {
    readonly requestId: string;
}

export type AuthMutationResult =
    & AuthMutationResultIdentity
    & (
        | RegisterResponse
        | LogoutResponse
        | Readonly<{
            kind: 'user-verifier-upgrade';
            outcome: AuthUserVerifierUpgradeOutcome;
        }>
        | Readonly<{
            kind: 'account-access-set';
            clientId: string;
            username: string;
            status: AuthUserStatus;
            endedSessionCount: number;
        }>
        | Readonly<{
            kind: 'password-replaced';
            username: string;
            status: AuthUserStatus;
            endedSessionCount: number;
        }>
        | Readonly<{
            kind: 'password-reset-issued';
            clientId: string;
            username: string;
            codeDigest: string;
            expiresAtEpochMs: number;
        }>
        | Readonly<{
            kind: 'session-issued';
            clientId: string;
            username: string;
            sessionId: string;
            accessTokenDigest: string;
            issuedAtEpochMs: number;
            expiresAtEpochMs: number;
        }>
        | Readonly<{
            kind: 'ws-ticket-issued';
            ticketDigest: string;
            sessionId: string;
            issuedAtEpochMs: number;
            expiresAtEpochMs: number;
        }>
        | Readonly<{
            kind: 'agent-ticket-consumed';
            clientId: string;
            username: string;
            sessionId: string;
            accessTokenDigest: string;
            issuedAtEpochMs: number;
            expiresAtEpochMs: number;
        }>
        | Readonly<{
            kind: 'agent-tickets-issued';
            tickets: readonly Readonly<{
                agentId: string;
                ticketDigest: string;
                sessionId: string;
                issuedAtEpochMs: number;
                expiresAtEpochMs: number;
            }>[];
        }>
    );

export interface AuthSessionEntries {
    readonly byToken: RuntimeStateEntryValue<PersistedAuthSession> | null;
    readonly bySession: RuntimeStateEntryValue<PersistedAuthSession> | null;
    readonly expiredByTokenEntry: RuntimeStateEntry | null;
    readonly expiredBySessionEntry: RuntimeStateEntry | null;
}

/**
 * One row for each account, which every write of a new session and every block advances. The two therefore conflict
 * when they overlap, and the later one reads again: no session of a blocked account is left behind.
 */
export type AccountSessionFenceEntry = RuntimeStateEntryValue<PersistedAccountSessionFence>;

export interface AuthAccountSessionEntries {
    readonly bySession: RuntimeStateEntryValue<PersistedAuthSession>;
    readonly byToken: RuntimeStateEntryValue<PersistedAuthSession> | null;
}

export type AuthMutationRead =
    | Readonly<{
        kind: 'register-user';
        byUsername: RuntimeStateEntryValue<PersistedAuthUser> | null;
        byClientId: RuntimeStateEntryValue<PersistedAuthUser> | null;
    }>
    | Readonly<{
        kind: 'upgrade-user-verifier';
        byUsername: RuntimeStateEntryValue<PersistedAuthUser> | null;
        byClientId: RuntimeStateEntryValue<PersistedAuthUser> | null;
    }>
    | (
        & Readonly<{
            kind: 'issue-session';
            userByUsername: RuntimeStateEntryValue<PersistedAuthUser> | null;
            userByClientId: RuntimeStateEntryValue<PersistedAuthUser> | null;
            sessionFence: AccountSessionFenceEntry | null;
        }>
        & AuthSessionEntries
    )
    | (Readonly<{ kind: 'logout-session'; }> & AuthSessionEntries)
    | Readonly<{
        kind: 'issue-ws-ticket';
        ticket: RuntimeStateEntryValue<PersistedWebSocketTicket> | null;
        expiredTicketEntry: RuntimeStateEntry | null;
        session: RuntimeStateEntryValue<PersistedAuthSession> | null;
    }>
    | Readonly<{
        kind: 'issue-agent-tickets';
        sessionFence: AccountSessionFenceEntry | null;
        authority: AuthSessionEntries;
        sessions: readonly AuthSessionEntries[];
        tickets: readonly (RuntimeStateEntryValue<PersistedAgentSessionTicket> | null)[];
        expiredTicketEntries: readonly (RuntimeStateEntry | null)[];
    }>
    | Readonly<{
        kind: 'consume-agent-ticket';
        ticket: RuntimeStateEntryValue<PersistedAgentSessionTicket> | null;
        session: RuntimeStateEntryValue<PersistedAuthSession> | null;
    }>
    | (
        & Readonly<{
            kind: 'set-account-access';
            sessionFence: AccountSessionFenceEntry | null;
            /** The live sessions a block ends; empty for an unblock. */
            sessions: readonly AuthAccountSessionEntries[];
        }>
        & AuthAdministeredAccountRead
    )
    | AuthPasswordResetIssueRead
    | AuthPasswordResetRead
    | AuthPasswordChangeRead;

export interface AuthPasswordResetIssueRead extends AuthAdministeredAccountRead {
    readonly kind: 'issue-password-reset';
    /** The account's present code, which the new one replaces. */
    readonly passwordReset: RuntimeStateEntryValue<PersistedPasswordReset> | null;
    readonly expiredPasswordResetEntry: RuntimeStateEntry | null;
}

export interface AuthPasswordResetRead extends AuthPasswordReplacementRead {
    readonly kind: 'reset-password';
    readonly targetIsAdministrator: boolean;
}

export interface AuthPasswordChangeRead extends AuthPasswordReplacementRead {
    readonly kind: 'change-password';
    readonly caller: AuthSessionEntries;
}

/** An administrator's session, and the account that their command names. */
export interface AuthAdministeredAccountRead {
    readonly administrator: AuthSessionEntries;
    /** Whether the configuration names the caller, and the account, as an administrator. */
    readonly callerIsAdministrator: boolean;
    readonly targetIsAdministrator: boolean;
    readonly byUsername: RuntimeStateEntryValue<PersistedAuthUser> | null;
    readonly byClientId: RuntimeStateEntryValue<PersistedAuthUser> | null;
}

/** The account whose password is replaced, and what the replacement ends. */
export interface AuthPasswordReplacementRead {
    readonly sessionFence: AccountSessionFenceEntry | null;
    readonly byUsername: RuntimeStateEntryValue<PersistedAuthUser> | null;
    readonly byClientId: RuntimeStateEntryValue<PersistedAuthUser> | null;
    /** The code that no longer works afterwards. */
    readonly passwordReset: RuntimeStateEntryValue<PersistedPasswordReset> | null;
    /** The live sessions that end; the caller's own goes on. */
    readonly sessions: readonly AuthAccountSessionEntries[];
}

export interface AuthMutationFacts {
    readonly kind: AuthMutationCommand['kind'];
    readonly serviceId: string;
    readonly traceId: string;
}

export interface AuthComputedSession {
    readonly session: PersistedAuthSession;
}

export interface AuthMutationDomainComputed {
    readonly command: AuthMutationCommand;
    readonly read: AuthMutationRead;
    readonly result: AuthMutationResult;
    readonly sessions: readonly AuthComputedSession[];
    readonly agentTickets: readonly PersistedAgentSessionTicket[];
    /** One close notice for each session the mutation ends. */
    readonly logoutOutboxes: readonly ResourceEntry[];
    readonly outcome: 'write' | 'replay' | 'no-op';
}

export type AuthPersistenceOperation =
    | Readonly<{
        kind: 'insert';
        namespace: string;
        key: string;
        value: string;
        expireAtIsoTimestamp: string;
        expectedRevision: null;
    }>
    | Readonly<{
        kind: 'update';
        namespace: string;
        key: string;
        value: string;
        expireAtIsoTimestamp: string;
        expectedRevision: number;
    }>
    | Readonly<{
        kind: 'delete';
        namespace: string;
        key: string;
        expectedRevision: number;
    }>;

export type AuthMutationComputed =
    & AuthMutationDomainComputed
    & Readonly<{
        persistence: Readonly<{
            operations: readonly AuthPersistenceOperation[];
            logoutOutboxes: readonly AppOutboxInsert[];
        }>;
    }>;
