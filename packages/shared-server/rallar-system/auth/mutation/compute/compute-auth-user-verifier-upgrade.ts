import type { RuntimeStateEntryValue } from '../../../../runtime-state/runtime-state-json-store.ts';
import type { AuthPasswordVerifier } from '../../credentials/auth-password-verifier.ts';
import type { PersistedAuthUser } from '../../persistence/persisted-auth-user.ts';
import type {
    AuthMutationDomainComputed,
    AuthMutationRead,
    AuthUserVerifierUpgradeExpected,
    UpgradeAuthUserVerifierCommand
} from '../auth-mutation-contracts.ts';

type UpgradeAuthUserVerifierRead = Extract<AuthMutationRead, { kind: 'upgrade-user-verifier'; }>;

/**
 * Writes only while both user rows still hold the verifier the login verified; any other row means a concurrent
 * upgrade or change won, and the upgrade is superseded without a write.
 */
export function computeAuthUserVerifierUpgrade(
    command: UpgradeAuthUserVerifierCommand,
    read: UpgradeAuthUserVerifierRead
): AuthMutationDomainComputed {
    const outcome = computeUpgradeOutcome(command, read);
    return {
        command,
        read,
        sessions: [],
        agentTickets: [],
        logoutOutbox: null,
        result: {
            requestId: command.requestId,
            kind: 'user-verifier-upgrade',
            outcome: outcome === 'no-op' ? 'superseded' : 'upgraded'
        },
        outcome
    };
}

export function toUpgradedAuthUser(
    user: PersistedAuthUser,
    command: UpgradeAuthUserVerifierCommand
): PersistedAuthUser {
    return {
        ...user,
        passwordHash: command.verifier.passwordHash,
        passwordSalt: command.verifier.passwordSalt,
        passwordAlgorithm: command.verifier.passwordAlgorithm,
        passwordIterations: command.verifier.passwordIterations,
        updatedAtEpochMs: command.capturedAtEpochMs
    };
}

function computeUpgradeOutcome(
    command: UpgradeAuthUserVerifierCommand,
    read: UpgradeAuthUserVerifierRead
): AuthMutationDomainComputed['outcome'] {
    if (read.byUsername === null || read.byClientId === null) {
        return 'no-op';
    }
    if (
        carriesVerifier(read.byUsername.value, command.verifier) &&
        carriesVerifier(read.byClientId.value, command.verifier)
    ) {
        return 'replay';
    }
    return isExpectedUser(read.byUsername, command.expected) && isExpectedUser(read.byClientId, command.expected)
        ? 'write'
        : 'no-op';
}

function carriesVerifier(user: PersistedAuthUser, verifier: AuthPasswordVerifier): boolean {
    return user.passwordHash === verifier.passwordHash &&
        user.passwordSalt === verifier.passwordSalt &&
        user.passwordAlgorithm === verifier.passwordAlgorithm &&
        user.passwordIterations === verifier.passwordIterations;
}

function isExpectedUser(
    user: RuntimeStateEntryValue<PersistedAuthUser>,
    expected: AuthUserVerifierUpgradeExpected
): boolean {
    return user.entry.revision === expected.userRevision && user.value.passwordHash === expected.passwordHash;
}
