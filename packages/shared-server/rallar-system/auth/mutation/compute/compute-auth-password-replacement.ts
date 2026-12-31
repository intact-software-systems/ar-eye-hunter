import type { PersistedAuthUser } from '../../persistence/persisted-auth-user.ts';
import { AUTH_PASSWORD_RESETS_NAMESPACE } from '../../persistence/persisted-password-reset.ts';
import type {
    AuthMutationDomainComputed,
    AuthMutationFacts,
    AuthMutationRead,
    AuthPasswordReplacementRead,
    AuthPersistenceOperation,
    ChangeAuthPasswordCommand,
    ResetAuthPasswordCommand
} from '../auth-mutation-contracts.ts';
import { AuthMutationRejectedError } from '../auth-mutation-rejected-error.ts';
import { computeAuthAccountWrites, toAccountSessionLogout } from './compute-auth-account-writes.ts';
import { toAuthLogoutOutbox } from './to-auth-logout-outbox.ts';
import { toAuthRuntimeDelete } from './to-auth-persistence-operation.ts';

export const NO_PASSWORD_REFUSAL = 'This account has no password that can be changed';

type AuthPasswordReplacementCommand = ChangeAuthPasswordCommand | ResetAuthPasswordCommand;

interface ComputeAuthPasswordReplacementInput {
    readonly command: AuthPasswordReplacementCommand;
    readonly read: AuthMutationRead & AuthPasswordReplacementRead;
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
            status: user.status,
            endedSessionCount: read.sessions.length
        },
        outcome: 'write'
    };
}

/** Any new password also takes away the account's reset code. */
export function computeAuthPasswordReplacementWrites(
    command: AuthPasswordReplacementCommand,
    read: AuthPasswordReplacementRead
): readonly AuthPersistenceOperation[] {
    return [
        ...computeAuthAccountWrites({ command, read, toUser: (user) => toAuthUserWithVerifier(user, command) }),
        ...(read.passwordReset === null
            ? []
            : [toAuthRuntimeDelete({ ...read.passwordReset.entry, namespace: AUTH_PASSWORD_RESETS_NAMESPACE })])
    ];
}

export function toAuthUserWithVerifier(
    user: PersistedAuthUser,
    command: Pick<AuthPasswordReplacementCommand, 'verifier' | 'capturedAtEpochMs'>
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
