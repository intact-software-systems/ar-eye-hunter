import type { PersistedAuthUser } from '../../persistence/persisted-auth-user.ts';
import type {
    AuthMutationDomainComputed,
    AuthMutationFacts,
    AuthMutationRead,
    ChangeAuthPasswordCommand
} from '../auth-mutation-contracts.ts';
import { AuthMutationRejectedError } from '../auth-mutation-rejected-error.ts';
import { toAccountSessionLogout } from './compute-auth-account-writes.ts';
import { toAuthLogoutOutbox } from './to-auth-logout-outbox.ts';

export const NO_PASSWORD_REFUSAL = 'This account has no password that can be changed';

interface ComputeAuthPasswordReplacementInput {
    readonly command: ChangeAuthPasswordCommand;
    readonly read: Extract<AuthMutationRead, { kind: ChangeAuthPasswordCommand['kind']; }>;
    readonly facts: Pick<AuthMutationFacts, 'serviceId' | 'traceId'>;
}

export function computeAuthPasswordReplacement(
    { command, read, facts }: ComputeAuthPasswordReplacementInput
): AuthMutationDomainComputed {
    const user = read.byUsername?.value;
    if (user === undefined) {
        throw new AuthMutationRejectedError(NO_PASSWORD_REFUSAL);
    }
    return {
        command,
        read,
        sessions: [],
        agentTickets: [],
        logoutOutboxes: read.sessions.map(({ bySession }) =>
            toAuthLogoutOutbox(toAccountSessionLogout(command, bySession.value), facts)
        ),
        result: {
            requestId: command.requestId,
            kind: 'password-replaced',
            username: user.username,
            endedSessionCount: read.sessions.length
        },
        outcome: 'write'
    };
}

export function toAuthUserWithVerifier(
    user: PersistedAuthUser,
    command: Pick<ChangeAuthPasswordCommand, 'verifier' | 'capturedAtEpochMs'>
): PersistedAuthUser {
    const { passwordHash, passwordSalt, passwordAlgorithm, passwordIterations } = command.verifier;
    return {
        ...user,
        passwordHash,
        passwordSalt,
        passwordAlgorithm,
        passwordIterations,
        updatedAtEpochMs: command.capturedAtEpochMs
    };
}
