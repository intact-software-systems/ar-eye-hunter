import { computeSha256CanonicalJson } from '../../../protocol/compute-sha256-canonical-json.ts';
import type { PersistedAuthSession } from '../../persistence/persisted-auth-session.ts';
import type { PersistedAuthUser } from '../../persistence/persisted-auth-user.ts';
import type {
    AuthMutationDomainComputed,
    AuthMutationFacts,
    AuthMutationRead,
    LogoutAuthSessionCommand,
    SetAuthAccountAccessCommand
} from '../auth-mutation-contracts.ts';
import { AuthMutationRejectedError } from '../auth-mutation-rejected-error.ts';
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

/** A block ends each session as that session's own logout does, under an id that is the session's within the request. */
export function toAccountSessionLogout(
    command: SetAuthAccountAccessCommand,
    session: PersistedAuthSession
): LogoutAuthSessionCommand {
    return {
        version: 1,
        kind: 'logout-session',
        requestId: `account-block-${
            computeSha256CanonicalJson({ requestId: command.requestId, sessionId: session.sessionId })
        }`,
        capturedAtEpochMs: command.capturedAtEpochMs,
        expected: session
    };
}

export function toAuthUserWithStatus(
    user: PersistedAuthUser,
    command: SetAuthAccountAccessCommand
): PersistedAuthUser {
    return { ...user, status: command.status, updatedAtEpochMs: command.capturedAtEpochMs };
}
