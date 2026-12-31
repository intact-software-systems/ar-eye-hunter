import type { AuthSessionRepository } from '../../persistence/auth-session-repository.ts';
import type { AuthUserRepository } from '../../persistence/auth-user-repository.ts';
import type {
    AuthAccountSessionEntries,
    AuthAccountTarget,
    AuthAdministeredAccountRead,
    AuthMutationRead,
    IssueAuthPasswordResetCommand,
    SetAuthAccountAccessCommand
} from '../auth-mutation-contracts.ts';
import { readAuthSessionEntries } from './read-auth-session-entries.ts';

type AuthAccountAccessRead = Extract<AuthMutationRead, { kind: 'set-account-access'; }>;

export interface ReadAdministeredAccountInput {
    readonly users: AuthUserRepository;
    readonly sessions: AuthSessionRepository;
    readonly command: SetAuthAccountAccessCommand | IssueAuthPasswordResetCommand;
    readonly adminClientIds: readonly string[];
}

export async function readAuthAccountAccess(
    input: ReadAdministeredAccountInput & Readonly<{ command: SetAuthAccountAccessCommand; }>
): Promise<AuthAccountAccessRead> {
    const { sessions, command } = input;
    const account = await readAdministeredAccount(input);
    const clientId = account.byClientId?.value.clientId;
    // Before the sessions: a login that commits after this read then conflicts with the block.
    const sessionFence = clientId === undefined ? null : await sessions.findAccountSessionFenceEntry(clientId) ?? null;
    return {
        kind: 'set-account-access',
        ...account,
        sessionFence,
        sessions: clientId !== undefined && command.status === 'disabled'
            ? await readAccountSessions(sessions, clientId)
            : []
    };
}

export async function readAdministeredAccount(
    { users, sessions, command, adminClientIds }: ReadAdministeredAccountInput
): Promise<AuthAdministeredAccountRead> {
    const administrator = await readAuthSessionEntries(sessions, command.administrator);
    const clientId = await readAccountClientId(users, command.target);
    const byClientId = clientId === null ? null : await users.findByClientIdEntry(clientId) ?? null;
    return {
        administrator,
        callerIsAdministrator: adminClientIds.includes(command.administrator.clientId),
        targetIsAdministrator: clientId !== null && adminClientIds.includes(clientId),
        byUsername: byClientId === null
            ? null
            : await users.findByNormalizedUsernameEntry(byClientId.value.normalizedUsername) ?? null,
        byClientId
    };
}

async function readAccountClientId(users: AuthUserRepository, target: AuthAccountTarget): Promise<string | null> {
    return target.kind === 'client-id'
        ? target.clientId
        : (await users.findByNormalizedUsername(target.normalizedUsername))?.clientId ?? null;
}

export async function readAccountSessions(
    sessions: AuthSessionRepository,
    clientId: string
): Promise<readonly AuthAccountSessionEntries[]> {
    const entries: AuthAccountSessionEntries[] = [];
    for (const bySession of await sessions.listSessionEntriesForClient(clientId)) {
        const byToken = await sessions.findSessionByAccessTokenDigestEntry(bySession.value.accessTokenDigest);
        entries.push({ bySession, byToken: byToken ?? null });
    }
    return entries;
}
