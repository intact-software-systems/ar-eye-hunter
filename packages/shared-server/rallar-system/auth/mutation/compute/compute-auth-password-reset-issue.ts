import { authClientIdKey } from '../../persistence/auth-storage-keys.ts';
import { AUTH_PASSWORD_RESETS_NAMESPACE } from '../../persistence/persisted-password-reset.ts';
import type {
    AuthMutationDomainComputed,
    AuthMutationRead,
    AuthPersistenceOperation,
    IssueAuthPasswordResetCommand
} from '../auth-mutation-contracts.ts';
import { AuthMutationRejectedError } from '../auth-mutation-rejected-error.ts';
import { toAuthRuntimeWrite } from './to-auth-persistence-operation.ts';

export const ADMINISTRATOR_RESET_REFUSAL = 'An administrator changes their own password';

type AuthPasswordResetIssueRead = Extract<AuthMutationRead, { kind: 'issue-password-reset'; }>;

export function computeAuthPasswordResetIssue(
    command: IssueAuthPasswordResetCommand,
    read: AuthPasswordResetIssueRead
): AuthMutationDomainComputed {
    const user = read.byClientId?.value;
    if (user === undefined) {
        throw read.targetIsAdministrator
            ? new AuthMutationRejectedError(ADMINISTRATOR_RESET_REFUSAL)
            : new AuthMutationRejectedError('Account not found', 404);
    }
    return {
        command,
        read,
        sessions: [],
        agentTickets: [],
        logoutOutboxes: [],
        result: {
            requestId: command.requestId,
            kind: 'password-reset-issued',
            clientId: user.clientId,
            username: user.username,
            codeDigest: command.codeDigest,
            expiresAtEpochMs: command.expiresAtEpochMs
        },
        outcome: 'write'
    };
}

/** An account has one row, so a newer code replaces an older one. */
export function computeAuthPasswordResetWrites(
    command: IssueAuthPasswordResetCommand,
    read: AuthPasswordResetIssueRead
): readonly AuthPersistenceOperation[] {
    if (read.byClientId === null) {
        throw new TypeError('Auth password reset persistence requires the user row');
    }
    const { clientId } = read.byClientId.value;
    return [toAuthRuntimeWrite({
        namespace: AUTH_PASSWORD_RESETS_NAMESPACE,
        key: authClientIdKey(clientId),
        value: {
            clientId,
            codeDigest: command.codeDigest,
            issuedAtEpochMs: command.capturedAtEpochMs,
            expiresAtEpochMs: command.expiresAtEpochMs
        },
        expireAtEpochMs: command.expiresAtEpochMs,
        expectedRevision: read.passwordReset?.entry.revision ?? read.expiredPasswordResetEntry?.revision ?? null
    })];
}
