import type { AuthMutationRead, SetAuthAccountAccessCommand } from '../auth-mutation-contracts.ts';
import {
    equalAuthJson,
    toAuthMutationValidationIssue,
    validateLiveSessionAuthority,
    type AuthMutationValidationIssue
} from './auth-mutation-validation.ts';

type AuthAccountAccessRead = Extract<AuthMutationRead, { kind: 'set-account-access'; }>;

export function validateAuthAccountAccess(
    command: SetAuthAccountAccessCommand,
    read: AuthAccountAccessRead
): readonly AuthMutationValidationIssue[] {
    const issues: AuthMutationValidationIssue[] = [...validateLiveSessionAuthority({
        expected: command.administrator,
        read: read.administrator,
        capturedAtEpochMs: command.capturedAtEpochMs,
        label: 'Administrator'
    })];
    if (!read.callerIsAdministrator) {
        issues.push(toAuthMutationValidationIssue('command.administrator', 'Admin access required', 403));
    }
    if (read.targetIsAdministrator) {
        issues.push(
            toAuthMutationValidationIssue(
                'command.target',
                'An administrator account cannot be blocked or unblocked',
                403
            )
        );
    }
    if (read.byClientId !== null && !equalAuthJson(read.byUsername?.value ?? null, read.byClientId.value)) {
        issues.push(toAuthMutationValidationIssue('read.byUsername', 'Account rows are inconsistent', 500));
    }
    return issues;
}
