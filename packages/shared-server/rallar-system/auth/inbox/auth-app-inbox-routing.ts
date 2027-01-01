import { AppInboxType } from '../../app-inbox/app-inbox-contracts.ts';
import type {
    AuthAccountTarget,
    AuthMutationCommand,
    AuthMutationIntent
} from '../mutation/auth-mutation-contracts.ts';
import { toAuthAccountTargetIdentity } from '../mutation/to-auth-account-target-identity.ts';

export const AUTH_STATE_APP_INBOX_TOPIC = 'app-inbox.auth-state';

export function toAuthAppInboxType(
    mutation: Readonly<{ kind: AuthMutationCommand['kind']; }>
): AppInboxType {
    switch (mutation.kind) {
        case 'register-user':
            return AppInboxType.AUTH_USER_REGISTER;
        case 'upgrade-user-verifier':
            return AppInboxType.AUTH_USER_VERIFIER_UPGRADE;
        case 'issue-session':
            return AppInboxType.AUTH_SESSION_ISSUE;
        case 'logout-session':
            return AppInboxType.AUTH_SESSION_LOGOUT;
        case 'issue-ws-ticket':
            return AppInboxType.AUTH_WS_TICKET_ISSUE;
        case 'issue-agent-tickets':
            return AppInboxType.AUTH_AGENT_SESSION_TICKETS_ISSUE;
        case 'consume-agent-ticket':
            return AppInboxType.AUTH_AGENT_SESSION_TICKET_CONSUME;
        case 'set-account-access':
            return AppInboxType.AUTH_ACCOUNT_ACCESS_SET;
        case 'change-password':
            return AppInboxType.AUTH_PASSWORD_CHANGE;
        case 'issue-password-reset':
            return AppInboxType.AUTH_PASSWORD_RESET_ISSUE;
        case 'reset-password':
            return AppInboxType.AUTH_PASSWORD_RESET;
    }
}

export function toAuthIntentContextId(intent: AuthMutationIntent): string {
    switch (intent.kind) {
        case 'register-user':
            return toAuthUsernameContextId(intent.kind, intent.registration.normalizedUsername);
        case 'upgrade-user-verifier':
            return toAuthUsernameContextId(intent.kind, intent.expected.normalizedUsername);
        case 'issue-session':
            return toAuthUsernameContextId(intent.kind, intent.authority.normalizedUsername);
        case 'logout-session':
            return toAuthSessionContextId(intent.expected.clientId, intent.expected.sessionId);
        case 'issue-ws-ticket':
        case 'issue-agent-tickets':
            return toAuthSessionContextId(intent.authority.clientId, intent.authority.sessionId);
        case 'consume-agent-ticket':
            return toAuthCredentialContextId(intent.ticketDigest);
        case 'set-account-access':
        case 'issue-password-reset':
            return toAuthAccountTargetContextId(intent.kind, intent.target);
        case 'reset-password':
            return toAuthUsernameContextId(intent.kind, intent.normalizedUsername);
        case 'change-password':
            return toAuthSessionContextId(intent.session.clientId, intent.session.sessionId);
    }
}

export function toAuthIntentSenderId(intent: AuthMutationIntent): string {
    switch (intent.kind) {
        case 'register-user':
            return intent.registration.normalizedUsername;
        case 'upgrade-user-verifier':
            return intent.expected.clientId;
        case 'issue-session':
            return intent.clientId;
        case 'logout-session':
            return intent.expected.clientId;
        case 'issue-ws-ticket':
        case 'issue-agent-tickets':
            return intent.authority.clientId;
        case 'consume-agent-ticket':
            return intent.ticketDigest;
        case 'set-account-access':
        case 'issue-password-reset':
            return intent.administrator.clientId;
        case 'reset-password':
            return intent.normalizedUsername;
        case 'change-password':
            return intent.session.clientId;
    }
}

export function toAuthCommandContextId(command: AuthMutationCommand): string {
    switch (command.kind) {
        case 'register-user':
            return toAuthUsernameContextId(command.kind, command.user.normalizedUsername);
        case 'upgrade-user-verifier':
            return toAuthUsernameContextId(command.kind, command.expected.normalizedUsername);
        case 'issue-session':
            return toAuthUsernameContextId(command.kind, command.authority.normalizedUsername);
        case 'logout-session':
            return toAuthSessionContextId(command.expected.clientId, command.expected.sessionId);
        case 'issue-ws-ticket':
            return toAuthSessionContextId(
                command.ticketRecord.clientId,
                command.ticketRecord.sessionId
            );
        case 'issue-agent-tickets':
            return toAuthSessionContextId(command.authority.clientId, command.authority.sessionId);
        case 'consume-agent-ticket':
            return toAuthCredentialContextId(command.ticketDigest);
        case 'set-account-access':
        case 'issue-password-reset':
            return toAuthAccountTargetContextId(command.kind, command.target);
        case 'reset-password':
            return toAuthUsernameContextId(command.kind, command.normalizedUsername);
        case 'change-password':
            return toAuthSessionContextId(command.session.clientId, command.session.sessionId);
    }
}

export function toAuthUsernameContextId(
    operation: 'register-user' | 'upgrade-user-verifier' | 'issue-session' | 'reset-password',
    normalizedUsername: string
): string {
    return toContextId([
        ['operation', operation],
        ['username', normalizedUsername]
    ]);
}

export function toAuthSessionContextId(clientId: string, sessionId: string): string {
    return toContextId([
        ['client', clientId],
        ['session', sessionId]
    ]);
}

export function toAuthAccountTargetContextId(
    operation: 'set-account-access' | 'issue-password-reset',
    target: AuthAccountTarget
): string {
    return `${toContextId([['operation', operation]])}:${toAuthAccountTargetIdentity(target)}`;
}

export function toAuthCredentialContextId(credentialDigest: string): string {
    return toContextId([['credential', credentialDigest]]);
}

function toContextId(parts: readonly (readonly [string, string])[]): string {
    return parts.map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join(':');
}

export function toAuthCommandSenderId(command: AuthMutationCommand): string {
    switch (command.kind) {
        case 'register-user':
            return command.user.clientId;
        case 'upgrade-user-verifier':
            return command.expected.clientId;
        case 'issue-session':
            return command.session.clientId;
        case 'logout-session':
            return command.expected.clientId;
        case 'issue-ws-ticket':
            return command.ticketRecord.clientId;
        case 'issue-agent-tickets':
            return command.authority.clientId;
        case 'consume-agent-ticket':
            return command.ticketDigest;
        case 'set-account-access':
        case 'issue-password-reset':
            return command.administrator.clientId;
        case 'reset-password':
            return command.normalizedUsername;
        case 'change-password':
            return command.session.clientId;
    }
}
