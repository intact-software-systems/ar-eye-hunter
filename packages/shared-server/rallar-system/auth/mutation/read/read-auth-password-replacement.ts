import type { AuthSessionRepository } from '../../persistence/auth-session-repository.ts';
import type { AuthUserRepository } from '../../persistence/auth-user-repository.ts';
import type {
    AuthMutationRead,
    AuthPasswordReplacementRead,
    ChangeAuthPasswordCommand
} from '../auth-mutation-contracts.ts';
import { readAccountSessions } from './read-auth-account-access.ts';
import { readAuthSessionEntries } from './read-auth-session-entries.ts';

interface AuthPasswordRepositories {
    readonly users: AuthUserRepository;
    readonly sessions: AuthSessionRepository;
}

export async function readAuthPasswordChange(
    repositories: AuthPasswordRepositories,
    command: ChangeAuthPasswordCommand
): Promise<Extract<AuthMutationRead, { kind: 'change-password'; }>> {
    const { clientId, sessionId } = command.session;
    const caller = await readAuthSessionEntries(repositories.sessions, command.session);
    const replacement = await readAuthPasswordReplacement(repositories, clientId);
    return {
        kind: command.kind,
        caller,
        ...replacement,
        sessions: replacement.sessions.filter(({ bySession }) => bySession.value.sessionId !== sessionId)
    };
}

async function readAuthPasswordReplacement(
    { users, sessions }: AuthPasswordRepositories,
    clientId: string
): Promise<AuthPasswordReplacementRead> {
    // Before the sessions: a login that commits after this read then conflicts with the new password.
    const sessionFence = await sessions.findAccountSessionFenceEntry(clientId) ?? null;
    const byClientId = await users.findByClientIdEntry(clientId) ?? null;
    return {
        sessionFence,
        byClientId,
        byUsername: byClientId === null
            ? null
            : await users.findByNormalizedUsernameEntry(byClientId.value.normalizedUsername) ?? null,
        sessions: byClientId === null ? [] : await readAccountSessions(sessions, clientId)
    };
}
