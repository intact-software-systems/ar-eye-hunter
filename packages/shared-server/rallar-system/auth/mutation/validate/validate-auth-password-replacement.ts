import type { AuthPasswordVerifier } from '../../credentials/auth-password-verifier.ts';
import type {
    AuthMutationRead,
    AuthPasswordReplacementRead,
    ChangeAuthPasswordCommand
} from '../auth-mutation-contracts.ts';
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

function validateAuthPasswordReplacement(
    verifier: AuthPasswordVerifier,
    read: AuthPasswordReplacementRead
): readonly AuthMutationValidationIssue[] {
    const issues = [...validateNewAuthPasswordVerifier(verifier, 'Auth password change')];
    if (!equalAuthJson(read.byUsername?.value ?? null, read.byClientId?.value ?? null)) {
        issues.push(toAuthMutationValidationIssue('read.byUsername', 'Account rows are inconsistent', 500));
    }
    return issues;
}
