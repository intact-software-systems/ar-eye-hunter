import type { AuthPasswordVerifier } from '../../credentials/auth-password-verifier.ts';
import { isPasswordResetAccepted } from '../../persistence/persisted-password-reset.ts';
import type {
    AuthMutationRead,
    AuthPasswordReplacementRead,
    ChangeAuthPasswordCommand,
    ResetAuthPasswordCommand
} from '../auth-mutation-contracts.ts';
import { PASSWORD_RESET_CODE_REFUSAL } from '../auth-mutation-rejected-error.ts';
import {
    equalAuthJson,
    toAuthMutationValidationIssue,
    validateLiveSessionAuthority,
    type AuthMutationValidationIssue
} from './auth-mutation-validation.ts';
import { validateNewAuthPasswordVerifier } from './validate-auth-user-verifier-upgrade.ts';

export function validateAuthPasswordChange(
    command: ChangeAuthPasswordCommand,
    read: Extract<AuthMutationRead, { kind: 'change-password'; }>
): readonly AuthMutationValidationIssue[] {
    const issues = [
        ...validateLiveSessionAuthority({
            expected: command.session,
            read: read.caller,
            capturedAtEpochMs: command.capturedAtEpochMs,
            label: 'Auth session'
        }),
        ...validateAuthPasswordReplacement(command.verifier, read)
    ];
    if (read.byClientId?.value.passwordHash !== command.provedPasswordHash) {
        issues.push(toAuthMutationValidationIssue('command.provedPasswordHash', 'The password has changed meanwhile'));
    }
    return issues;
}

export function validateAuthPasswordReset(
    command: ResetAuthPasswordCommand,
    read: Extract<AuthMutationRead, { kind: 'reset-password'; }>
): readonly AuthMutationValidationIssue[] {
    const issues = [...validateAuthPasswordReplacement(command.verifier, read)];
    const presented = { codeDigest: command.codeDigest, atEpochMs: command.capturedAtEpochMs };
    if (read.targetIsAdministrator || !isPasswordResetAccepted(read.passwordReset?.value, presented)) {
        issues.push(toAuthMutationValidationIssue('command.codeDigest', PASSWORD_RESET_CODE_REFUSAL, 403));
    }
    return issues;
}

function validateAuthPasswordReplacement(
    verifier: AuthPasswordVerifier,
    read: AuthPasswordReplacementRead
): readonly AuthMutationValidationIssue[] {
    const issues = [...validateNewAuthPasswordVerifier(verifier, 'Auth password replacement')];
    if (!equalAuthJson(read.byUsername?.value ?? null, read.byClientId?.value ?? null)) {
        issues.push(toAuthMutationValidationIssue('read.byUsername', 'Account rows are inconsistent', 500));
    }
    return issues;
}
