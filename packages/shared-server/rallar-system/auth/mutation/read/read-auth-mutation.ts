import type { RuntimeStateEntryValue } from '../../../../runtime-state/runtime-state-json-store.ts';
import type { RuntimeStateEntry } from '../../../../runtime-state/runtime-state-repository.ts';
import type { AuthSessionRepository } from '../../persistence/auth-session-repository.ts';
import type { AuthUserRepository } from '../../persistence/auth-user-repository.ts';
import type { PersistedAgentSessionTicket } from '../../persistence/persisted-auth-ticket.ts';
import type {
    AuthMutationCommand,
    AuthMutationRead,
    AuthSessionEntries
} from '../auth-mutation-contracts.ts';
import { readAuthAccountAccess } from './read-auth-account-access.ts';
import { readAuthPasswordChange, readAuthPasswordReset } from './read-auth-password-replacement.ts';
import { readAuthPasswordResetIssue } from './read-auth-password-reset-issue.ts';
import { readAuthSessionEntries } from './read-auth-session-entries.ts';

type AuthUserRegistrationRead = Extract<AuthMutationRead, { kind: 'register-user'; }>;
type AuthUserVerifierUpgradeRead = Extract<AuthMutationRead, { kind: 'upgrade-user-verifier'; }>;
type AuthSessionIssueRead = Extract<AuthMutationRead, { kind: 'issue-session'; }>;
type AuthWebSocketTicketIssueRead = Extract<AuthMutationRead, { kind: 'issue-ws-ticket'; }>;
type AuthAgentTicketsIssueRead = Extract<AuthMutationRead, { kind: 'issue-agent-tickets'; }>;
type AuthAgentTicketConsumeRead = Extract<AuthMutationRead, { kind: 'consume-agent-ticket'; }>;

export interface ReadAuthMutationInput {
    readonly users: AuthUserRepository;
    readonly sessions: AuthSessionRepository;
    readonly command: AuthMutationCommand;
    readonly adminClientIds: readonly string[];
}

export async function readAuthMutation(
    { users, sessions, command, adminClientIds }: ReadAuthMutationInput
): Promise<AuthMutationRead> {
    switch (command.kind) {
        case 'register-user':
            return await readAuthUserRegistration(users, command);
        case 'upgrade-user-verifier':
            return await readAuthUserVerifierUpgrade(users, command);
        case 'issue-session':
            return await readAuthSessionIssue(users, sessions, command);
        case 'logout-session':
            return { kind: command.kind, ...(await readAuthSessionEntries(sessions, command.expected)) };
        case 'issue-ws-ticket':
            return await readAuthWebSocketTicketIssue(sessions, command);
        case 'issue-agent-tickets':
            return await readAuthAgentTicketsIssue(sessions, command);
        case 'consume-agent-ticket':
            return await readAuthAgentTicketConsume(sessions, command);
        case 'set-account-access':
            return await readAuthAccountAccess({ users, sessions, command, adminClientIds });
        case 'change-password':
            return await readAuthPasswordChange({ users, sessions }, command);
        case 'reset-password':
            return await readAuthPasswordReset({ users, sessions }, command, adminClientIds);
        case 'issue-password-reset':
            return await readAuthPasswordResetIssue({ users, sessions, command, adminClientIds });
    }
}

async function readAuthUserRegistration(
    users: AuthUserRepository,
    command: Extract<AuthMutationCommand, { kind: 'register-user'; }>
): Promise<AuthUserRegistrationRead> {
    return {
        kind: command.kind,
        byUsername: (await users.findByNormalizedUsernameEntry(command.user.normalizedUsername)) ?? null,
        byClientId: (await users.findByClientIdEntry(command.user.clientId)) ?? null
    };
}

async function readAuthUserVerifierUpgrade(
    users: AuthUserRepository,
    command: Extract<AuthMutationCommand, { kind: 'upgrade-user-verifier'; }>
): Promise<AuthUserVerifierUpgradeRead> {
    return {
        kind: command.kind,
        byUsername: (await users.findByNormalizedUsernameEntry(command.expected.normalizedUsername)) ?? null,
        byClientId: (await users.findByClientIdEntry(command.expected.clientId)) ?? null
    };
}

async function readAuthSessionIssue(
    users: AuthUserRepository,
    sessions: AuthSessionRepository,
    command: Extract<AuthMutationCommand, { kind: 'issue-session'; }>
): Promise<AuthSessionIssueRead> {
    // Before the account's rows: a block that commits after this read then conflicts with the session's write.
    const sessionFence = (await sessions.findAccountSessionFenceEntry(command.authority.clientId)) ?? null;
    const byToken = await sessions.readSessionByAccessTokenDigestEntry(
        command.session.accessTokenDigest
    );
    const bySession = await sessions.readSessionBySessionIdEntry(command.session.sessionId);
    return {
        kind: command.kind,
        userByUsername: (await users.findByNormalizedUsernameEntry(command.authority.normalizedUsername)) ?? null,
        userByClientId: (await users.findByClientIdEntry(command.authority.clientId)) ?? null,
        byToken: byToken.value ?? null,
        bySession: bySession.value ?? null,
        sessionFence,
        expiredByTokenEntry: byToken.expiredEntry ?? null,
        expiredBySessionEntry: bySession.expiredEntry ?? null
    };
}

async function readAuthWebSocketTicketIssue(
    sessions: AuthSessionRepository,
    command: Extract<AuthMutationCommand, { kind: 'issue-ws-ticket'; }>
): Promise<AuthWebSocketTicketIssueRead> {
    const ticket = await sessions.readWebSocketTicketByDigestEntry(command.ticketRecord.ticketDigest);
    const session = (await sessions.findSessionBySessionIdEntry(command.ticketRecord.sessionId)) ?? null;
    return {
        kind: command.kind,
        ticket: ticket.value ?? null,
        expiredTicketEntry: ticket.expiredEntry ?? null,
        session
    };
}

async function readAuthAgentTicketsIssue(
    sessions: AuthSessionRepository,
    command: Extract<AuthMutationCommand, { kind: 'issue-agent-tickets'; }>
): Promise<AuthAgentTicketsIssueRead> {
    // Before the authority's rows, for the same reason as at a login.
    const sessionFence = (await sessions.findAccountSessionFenceEntry(command.authority.clientId)) ?? null;
    const authority = await readAuthSessionEntries(sessions, command.authority);
    const sessionEntries: AuthSessionEntries[] = [];
    const ticketEntries: Array<RuntimeStateEntryValue<PersistedAgentSessionTicket> | null> = [];
    const expiredTicketEntries: Array<RuntimeStateEntry | null> = [];
    for (const ticket of command.tickets) {
        sessionEntries.push(await readAuthSessionEntries(sessions, ticket));
        const ticketRead = await sessions.readAgentSessionTicketByDigestEntry(ticket.ticketDigest);
        ticketEntries.push(ticketRead.value ?? null);
        expiredTicketEntries.push(ticketRead.expiredEntry ?? null);
    }
    return {
        kind: command.kind,
        sessionFence,
        authority,
        sessions: sessionEntries,
        tickets: ticketEntries,
        expiredTicketEntries
    };
}

async function readAuthAgentTicketConsume(
    sessions: AuthSessionRepository,
    command: Extract<AuthMutationCommand, { kind: 'consume-agent-ticket'; }>
): Promise<AuthAgentTicketConsumeRead> {
    const ticket = (await sessions.findAgentSessionTicketByDigestEntry(command.ticketDigest)) ?? null;
    return {
        kind: command.kind,
        ticket,
        session: ticket
            ? ((await sessions.findSessionBySessionIdEntry(ticket.value.sessionId)) ?? null)
            : null
    };
}
