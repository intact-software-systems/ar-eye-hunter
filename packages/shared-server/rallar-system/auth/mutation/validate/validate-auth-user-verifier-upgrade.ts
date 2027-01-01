import {
    AUTH_PASSWORD_ALGORITHM,
    AUTH_PASSWORD_ITERATIONS,
    type AuthPasswordVerifier
} from '../../credentials/auth-password-verifier.ts';
import type { PersistedAuthUser } from '../../persistence/persisted-auth-user.ts';
import type {
    AuthMutationDomainComputed,
    AuthMutationRead,
    UpgradeAuthUserVerifierCommand
} from '../auth-mutation-contracts.ts';
import {
    equalAuthJson,
    toAuthMutationTypeValidationIssue,
    toAuthMutationValidationIssue,
    type AuthMutationValidationIssue
} from './auth-mutation-validation.ts';

interface ValidateAuthUserVerifierUpgradeInput {
    readonly command: UpgradeAuthUserVerifierCommand;
    readonly read: Extract<AuthMutationRead, { kind: 'upgrade-user-verifier'; }>;
    readonly outcome: AuthMutationDomainComputed['outcome'];
}

export function validateAuthUserVerifierUpgrade(
    validation: ValidateAuthUserVerifierUpgradeInput
): readonly AuthMutationValidationIssue[] {
    const { command, read } = validation;
    const issues: AuthMutationValidationIssue[] = [
        ...validateNewAuthPasswordVerifier(command.verifier, 'Auth user verifier upgrade')
    ];
    if ((read.byUsername === null) !== (read.byClientId === null)) {
        issues.push(toAuthMutationValidationIssue('read', 'Auth user indexes are inconsistent', 500));
    }
    if (validation.outcome !== 'write' || read.byUsername === null || read.byClientId === null) {
        return issues;
    }
    return [...issues, ...validateUpgradedUser(command, read.byUsername.value, read.byClientId.value)];
}

export function validateNewAuthPasswordVerifier(
    verifier: AuthPasswordVerifier,
    label: string
): readonly AuthMutationValidationIssue[] {
    const issues: AuthMutationValidationIssue[] = [];
    if (verifier.passwordAlgorithm !== AUTH_PASSWORD_ALGORITHM) {
        issues.push(
            toAuthMutationTypeValidationIssue('command.verifier', `${label} algorithm is invalid`)
        );
    }
    if (verifier.passwordIterations < AUTH_PASSWORD_ITERATIONS) {
        issues.push(
            toAuthMutationTypeValidationIssue(
                'command.verifier',
                `${label} is below the current work factor`
            )
        );
    }
    return issues;
}

function validateUpgradedUser(
    command: UpgradeAuthUserVerifierCommand,
    user: PersistedAuthUser,
    userByClientId: PersistedAuthUser
): readonly AuthMutationValidationIssue[] {
    const issues: AuthMutationValidationIssue[] = [];
    if (!equalAuthJson(user, userByClientId)) {
        issues.push(toAuthMutationValidationIssue('read', 'Auth user indexes are inconsistent', 500));
    }
    if (user.passwordIterations >= command.verifier.passwordIterations) {
        issues.push(
            toAuthMutationValidationIssue(
                'read.user',
                'Auth user verifier upgrade does not raise the stored work factor'
            )
        );
    }
    if (user.status !== 'active') {
        issues.push(
            toAuthMutationValidationIssue('read.user', 'Auth user verifier upgrade requires an active user', 403)
        );
    }
    if (
        user.clientId !== command.expected.clientId || user.normalizedUsername !== command.expected.normalizedUsername
    ) {
        issues.push(toAuthMutationValidationIssue('read.user', 'Auth user verifier upgrade identity differs', 403));
    }
    return issues;
}
