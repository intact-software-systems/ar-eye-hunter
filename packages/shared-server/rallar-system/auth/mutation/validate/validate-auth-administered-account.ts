import type {
    AuthAdministeredAccountRead,
    IssueAuthPasswordResetCommand,
    SetAuthAccountAccessCommand
} from '../auth-mutation-contracts.ts';
import {
    equalAuthJson,
    toAuthMutationValidationIssue,
    validateLiveSessionAuthority,
    type AuthMutationValidationIssue
} from './auth-mutation-validation.ts';

interface ValidateAuthAdministeredAccountInput {
    readonly command: SetAuthAccountAccessCommand | IssueAuthPasswordResetCommand;
    readonly read: AuthAdministeredAccountRead;
    /** Why an administrator cannot be the account that the command names. */
    readonly administratorRefusal: string;
}

export function validateAuthAdministeredAccount(
    { command, read, administratorRefusal }: ValidateAuthAdministeredAccountInput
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
        issues.push(toAuthMutationValidationIssue('command.target', administratorRefusal, 409));
    }
    if (read.byClientId !== null && !equalAuthJson(read.byUsername?.value ?? null, read.byClientId.value)) {
        issues.push(toAuthMutationValidationIssue('read.byUsername', 'Account rows are inconsistent', 500));
    }
    return issues;
}
