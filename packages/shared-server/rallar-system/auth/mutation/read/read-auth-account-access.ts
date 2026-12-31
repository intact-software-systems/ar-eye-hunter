import type { AuthSessionRepository } from '../../persistence/auth-session-repository.ts';
import type { AuthUserRepository } from '../../persistence/auth-user-repository.ts';
import type {
    AuthAccountSessionEntries,
    AuthAccountTarget,
    AuthMutationRead,
    SetAuthAccountAccessCommand
} from '../auth-mutation-contracts.ts';
import { readAuthSessionEntries } from './read-auth-session-entries.ts';

type AuthAccountAccessRead = Extract<AuthMutationRead, { kind: 'set-account-access'; }>;

export interface ReadAuthAccountAccessInput {
    readonly users: AuthUserRepository;
    readonly sessions: AuthSessionRepository;
    readonly command: SetAuthAccountAccessCommand;
    readonly adminClientIds: readonly string[];
}

export async function readAuthAccountAccess(input: ReadAuthAccountAccessInput): Promise<AuthAccountAccessRead> {
    const { users, sessions, command, adminClientIds } = input;
    const administrator = await readAuthSessionEntries(sessions, command.administrator);
    const clientId = await readAccountClientId(users, command.target);
    // Before the sessions: a login that commits after this read then conflicts with the block.
    const sessionFence = clientId === null ? null : await sessions.findAccountSessionFenceEntry(clientId) ?? null;
    const byClientId = clientId === null ? null : await users.findByClientIdEntry(clientId) ?? null;
    const byUsername = byClientId === null
        ? null
        : await users.findByNormalizedUsernameEntry(byClientId.value.normalizedUsername) ?? null;
    return {
        kind: 'set-account-access',
        administrator,
        callerIsAdministrator: adminClientIds.includes(command.administrator.clientId),
        targetIsAdministrator: clientId !== null && adminClientIds.includes(clientId),
        sessionFence,
        byUsername,
        byClientId,
        sessions: byClientId !== null && command.status === 'disabled'
            ? await readAccountSessions(sessions, byClientId.value.clientId)
            : []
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
