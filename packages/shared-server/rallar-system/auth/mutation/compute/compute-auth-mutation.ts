import type {
    AuthMutationCommand,
    AuthMutationComputed,
    AuthMutationDomainComputed,
    AuthMutationFacts,
    AuthMutationRead,
    AuthPasswordResetIssueRead
} from '../auth-mutation-contracts.ts';
import { assertMatchingAuthKind } from '../validate/auth-mutation-validation.ts';
import { computeAuthAccountAccess } from './compute-auth-account-access.ts';
import { computeAuthAgentTicketMutation } from './compute-auth-agent-ticket-mutation.ts';
import { computeAuthPasswordReplacement } from './compute-auth-password-replacement.ts';
import { computeAuthPasswordResetIssue } from './compute-auth-password-reset-issue.ts';
import { computeAuthPersistence } from './compute-auth-persistence.ts';
import { computeAuthSessionMutation } from './compute-auth-session-mutation.ts';
import { computeAuthTicketMutation } from './compute-auth-ticket-mutation.ts';
import { computeAuthUserRegistration } from './compute-auth-user-registration.ts';
import { computeAuthUserVerifierUpgrade } from './compute-auth-user-verifier-upgrade.ts';

export interface ComputeAuthMutationInput {
    readonly command: AuthMutationCommand;
    readonly read: AuthMutationRead;
    readonly facts: AuthMutationFacts;
}

export function computeAuthMutation(input: ComputeAuthMutationInput): AuthMutationComputed {
    assertMatchingAuthKind(input.command, input.read);
    assertMatchingFacts(input.command, input.facts);
    const commandKind = input.command.kind;
    const computed = (() => {
        switch (commandKind) {
            case 'register-user':
                return computeAuthUserRegistration(
                    input.command as Extract<AuthMutationCommand, { kind: 'register-user'; }>,
                    input.read as Extract<AuthMutationRead, { kind: 'register-user'; }>
                );
            case 'upgrade-user-verifier':
                return computeAuthUserVerifierUpgrade(
                    input.command as Extract<AuthMutationCommand, { kind: 'upgrade-user-verifier'; }>,
                    input.read as Extract<AuthMutationRead, { kind: 'upgrade-user-verifier'; }>
                );
            case 'issue-session':
            case 'logout-session':
                return computeAuthSessionMutation({
                    kind: commandKind,
                    command: input.command,
                    read: input.read,
                    facts: input.facts
                });
            case 'issue-ws-ticket':
                return computeAuthTicketMutation({
                    kind: commandKind,
                    command: input.command,
                    read: input.read
                });
            case 'issue-agent-tickets':
            case 'consume-agent-ticket':
                return computeAuthAgentTicketMutation({
                    kind: commandKind,
                    command: input.command,
                    read: input.read
                });
            case 'set-account-access':
                return computeAuthAccountAccess({
                    command: input.command as Extract<AuthMutationCommand, { kind: 'set-account-access'; }>,
                    read: input.read as Extract<AuthMutationRead, { kind: 'set-account-access'; }>,
                    facts: input.facts
                });
            case 'change-password':
            case 'reset-password':
            case 'issue-password-reset':
                return computeAuthPasswordMutation(input);
        }
    })();
    return { ...computed, persistence: computeAuthPersistence(computed, commandKind) };
}

function computeAuthPasswordMutation({ command, read, facts }: ComputeAuthMutationInput): AuthMutationDomainComputed {
    if (command.kind === 'issue-password-reset') {
        return computeAuthPasswordResetIssue(
            command,
            read as AuthPasswordResetIssueRead
        );
    }
    return computeAuthPasswordReplacement({
        command: command as Extract<AuthMutationCommand, { kind: 'change-password' | 'reset-password'; }>,
        read: read as Extract<AuthMutationRead, { kind: 'change-password' | 'reset-password'; }>,
        facts
    });
}

function assertMatchingFacts(command: AuthMutationCommand, facts: AuthMutationFacts): void {
    if (facts.kind !== command.kind) {
        throw new TypeError('Auth command/facts operation differs');
    }
}
