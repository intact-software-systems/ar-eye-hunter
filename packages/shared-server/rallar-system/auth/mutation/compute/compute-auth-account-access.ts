import type { PersistedAuthUser } from '../../persistence/persisted-auth-user.ts';
import type {
    AuthMutationDomainComputed,
    AuthMutationFacts,
    AuthMutationRead,
    SetAuthAccountAccessCommand
} from '../auth-mutation-contracts.ts';
import { AuthMutationRejectedError } from '../auth-mutation-rejected-error.ts';
import { toAccountSessionLogout } from './compute-auth-account-writes.ts';
import { toAuthLogoutOutbox } from './to-auth-logout-outbox.ts';

export const ADMINISTRATOR_TARGET_REFUSAL = 'An administrator account cannot be blocked or unblocked';

interface ComputeAuthAccountAccessInput {
    readonly command: SetAuthAccountAccessCommand;
    readonly read: Extract<AuthMutationRead, { kind: 'set-account-access'; }>;
    readonly facts: Pick<AuthMutationFacts, 'serviceId' | 'traceId'>;
}

export function computeAuthAccountAccess(input: ComputeAuthAccountAccessInput): AuthMutationDomainComputed {
    const { command, read, facts } = input;
    const user = read.byClientId?.value;
    if (user === undefined) {
        throw read.targetIsAdministrator
            ? new AuthMutationRejectedError(ADMINISTRATOR_TARGET_REFUSAL)
            : new AuthMutationRejectedError('Account not found', 404);
    }
    const isUnchanged = user.status === command.status && read.sessions.length === 0;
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
            kind: 'account-access-set',
            clientId: user.clientId,
            username: user.username,
            status: command.status,
            endedSessionCount: read.sessions.length
        },
        outcome: isUnchanged ? 'no-op' : 'write'
    };
}

export function toAuthUserWithStatus(
    user: PersistedAuthUser,
    command: SetAuthAccountAccessCommand
): PersistedAuthUser {
    return { ...user, status: command.status, updatedAtEpochMs: command.capturedAtEpochMs };
}
