import {
    validateComputedData,
    validateComputedProjection
} from '../../../computed-data-validation.ts';
import type {
    AuthMutationCommand,
    AuthMutationComputed,
    AuthMutationFacts,
    AuthMutationRead,
    AuthPasswordChangeRead,
    AuthPasswordResetIssueRead,
    AuthPasswordResetRead,
    ChangeAuthPasswordCommand,
    IssueAuthPasswordResetCommand,
    ResetAuthPasswordCommand
} from '../auth-mutation-contracts.ts';
import { ADMINISTRATOR_TARGET_REFUSAL } from '../compute/compute-auth-account-access.ts';
import { computeAuthMutation } from '../compute/compute-auth-mutation.ts';
import { ADMINISTRATOR_RESET_REFUSAL } from '../compute/compute-auth-password-reset-issue.ts';
import {
    toAuthMutationTypeValidationIssue,
    toAuthMutationValidationIssue,
    type AuthMutationValidationIssue
} from './auth-mutation-validation.ts';
import { validateAuthAdministeredAccount } from './validate-auth-administered-account.ts';
import { validateAuthAgentTicketMutation } from './validate-auth-agent-ticket-mutation.ts';
import { validateAuthPasswordChange, validateAuthPasswordReset } from './validate-auth-password-replacement.ts';
import { validateAuthSessionMutation } from './validate-auth-session-mutation.ts';
import { validateAuthTicketMutation } from './validate-auth-ticket-mutation.ts';
import { validateAuthUserMutation } from './validate-auth-user-mutation.ts';
import { validateAuthUserVerifierUpgrade } from './validate-auth-user-verifier-upgrade.ts';

export interface ValidateAuthMutationInput {
    readonly command: AuthMutationCommand;
    readonly read: AuthMutationRead;
    readonly facts: AuthMutationFacts;
    readonly computed: AuthMutationComputed;
}

export function validateAuthMutation(
    input: ValidateAuthMutationInput
): readonly AuthMutationValidationIssue[] {
    const { command, read, facts, computed } = input;
    const issues: AuthMutationValidationIssue[] = [
        ...validateComputedData(computed, 'computed')
    ];
    if (issues.length > 0) {
        return issues;
    }
    issues.push(...validateAuthMutationInputKinds(input));
    if (command.kind !== read.kind || command.kind !== facts.kind) {
        return issues;
    }
    if (computed.command !== command || computed.read !== read) {
        issues.push(toAuthMutationTypeValidationIssue('computed', 'Auth computed input identity differs'));
    }
    const commandKind = command.kind;
    switch (commandKind) {
        case 'register-user':
            issues.push(...validateAuthUserMutation({ kind: commandKind, command, read }));
            break;
        case 'upgrade-user-verifier':
            issues.push(...validateAuthUserVerifierUpgrade({
                command,
                read: read as Extract<AuthMutationRead, { kind: 'upgrade-user-verifier'; }>,
                outcome: computed.outcome
            }));
            break;
        case 'issue-session':
            issues.push(...validateAuthSessionMutation({ kind: commandKind, command, read, facts, computed }));
            issues.push(...validateAuthUserMutation({ kind: commandKind, command, read }));
            break;
        case 'logout-session':
            issues.push(...validateAuthSessionMutation({ kind: commandKind, command, read, facts, computed }));
            break;
        case 'issue-ws-ticket':
            issues.push(...validateAuthTicketMutation({ kind: commandKind, command, read }));
            break;
        case 'issue-agent-tickets':
        case 'consume-agent-ticket':
            issues.push(...validateAuthAgentTicketMutation({ kind: commandKind, command, read, computed }));
            break;
        case 'set-account-access':
            issues.push(...validateAuthAdministeredAccount({
                command,
                read: read as Extract<AuthMutationRead, { kind: 'set-account-access'; }>,
                administratorRefusal: ADMINISTRATOR_TARGET_REFUSAL
            }));
            break;
        case 'issue-password-reset':
        case 'reset-password':
        case 'change-password':
            issues.push(...validateAuthPasswordMutation(command, read));
            break;
    }
    if (issues.length === 0) {
        const expected = computeAuthMutation({ command, read, facts });
        issues.push(...validateComputedProjection(expected, computed, 'computed'));
    }
    return issues;
}

function validateAuthPasswordMutation(
    command: IssueAuthPasswordResetCommand | ResetAuthPasswordCommand | ChangeAuthPasswordCommand,
    read: AuthMutationRead
): readonly AuthMutationValidationIssue[] {
    switch (command.kind) {
        case 'issue-password-reset':
            return validateAuthAdministeredAccount({
                command,
                read: read as AuthPasswordResetIssueRead,
                administratorRefusal: ADMINISTRATOR_RESET_REFUSAL
            });
        case 'reset-password':
            return validateAuthPasswordReset(command, read as AuthPasswordResetRead);
        case 'change-password':
            return validateAuthPasswordChange(command, read as AuthPasswordChangeRead);
    }
}

function validateAuthMutationInputKinds(
    { command, read, facts }: ValidateAuthMutationInput
): readonly AuthMutationValidationIssue[] {
    const issues: AuthMutationValidationIssue[] = [];
    if (command.capturedAtEpochMs < 0) {
        issues.push(
            toAuthMutationValidationIssue(
                'command.capturedAtEpochMs',
                'Auth command timestamp is invalid'
            )
        );
    }
    if (command.kind !== read.kind) {
        issues.push(toAuthMutationTypeValidationIssue('read.kind', 'Auth command/read operation differs'));
    }
    if (command.kind !== facts.kind) {
        issues.push(toAuthMutationTypeValidationIssue('facts.kind', 'Auth command/facts operation differs'));
    }
    return issues;
}
