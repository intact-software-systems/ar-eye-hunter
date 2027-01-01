import {
    computeRuntimeStateObservations,
    type RuntimeStateObservations
} from '../../runtime-state/observation/runtime-state-observation.ts';
import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import { AuthMutationRejectedError } from '../auth/mutation/auth-mutation-rejected-error.ts';
import { AUTH_SESSIONS_BY_SESSION_NAMESPACE } from '../auth/persistence/auth-storage-keys.ts';
import type { PersistedAuthSession } from '../auth/persistence/persisted-auth-session.ts';
import type { AccountRemovalAdministrator } from './account-removal-command.ts';

export interface AccountRemovalAuthorityRead {
    readonly administrator: RuntimeStateEntryValue<PersistedAuthSession> | null;
    readonly callerIsAdministrator: boolean;
    readonly targetIsAdministrator: boolean;
    readonly nowEpochMs: number;
}

export function validateAccountRemovalAuthority(
    expected: AccountRemovalAdministrator,
    read: AccountRemovalAuthorityRead
): readonly AuthMutationRejectedError[] {
    const session = read.administrator?.value;
    const issues: AuthMutationRejectedError[] = [];
    if (
        session === undefined || session.clientId !== expected.clientId ||
        session.issuedAtEpochMs !== expected.issuedAtEpochMs || session.expiresAtEpochMs <= read.nowEpochMs
    ) {
        issues.push(new AuthMutationRejectedError('Administrator session is unavailable', 401));
    }
    if (!read.callerIsAdministrator) {
        issues.push(new AuthMutationRejectedError('Admin access required', 403));
    }
    if (read.targetIsAdministrator) {
        issues.push(new AuthMutationRejectedError('An administrator account cannot be removed', 409));
    }
    return issues;
}

/** The write holds only while each of these sessions, the administrator's first, is the one that was read. */
export function computeSessionObservations(
    sessions: readonly (RuntimeStateEntryValue<PersistedAuthSession> | null)[]
): RuntimeStateObservations {
    return computeRuntimeStateObservations(
        sessions.filter((session) => session !== null).map(({ entry }) => ({
            namespace: AUTH_SESSIONS_BY_SESSION_NAMESPACE,
            key: entry.key,
            entry
        }))
    );
}
