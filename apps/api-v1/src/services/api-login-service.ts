import type { AuthPasswordDerivationAdmission } from '@shared-server/rallar-system/auth/credentials/auth-password-derivation-admission.ts';
import { computeAuthPasswordVerifierNeedsUpgrade } from '@shared-server/rallar-system/auth/credentials/auth-password-verifier.ts';
import type { AppAuthInboxService } from '@shared-server/rallar-system/auth/inbox/app-auth-inbox-service.ts';
import {
    authenticateAuthUser,
    toRegisteredUserIdentity,
    type AuthenticatedUserIdentity,
    type AuthUserLoginRepository,
    type LoginClientData
} from '@shared-server/rallar-system/auth/login/authenticate-auth-user.ts';
import type { PersistedAuthUser } from '@shared-server/rallar-system/auth/persistence/persisted-auth-user.ts';
import type { RuntimeStateEntryValue } from '@shared-server/runtime-state/runtime-state-json-store.ts';
import type { LoginRequest } from '@shared/api/api-config.ts';

export interface LoginInput {
    readonly identity: AppAuthInboxService.RequestIdentity;
    readonly request: LoginRequest;
    readonly userRepository: AuthUserLoginRepository;
    readonly staticClients: readonly LoginClientData[];
    readonly passwordDerivationAdmission: AuthPasswordDerivationAdmission;
    readonly appAuthInbox: Pick<AppAuthInboxService, 'upgradeUserVerifier'>;
}

/**
 * A verifier below the current count is upgraded before the session is issued, so a retried login verifies against
 * the new verifier, attempts no upgrade, and issues with the same user revision.
 */
export async function login(input: LoginInput): Promise<AuthenticatedUserIdentity | undefined> {
    const authenticated = await authenticateLogin(input);
    const verifiedUser = authenticated?.verifiedUser;
    if (verifiedUser === undefined || !computeAuthPasswordVerifierNeedsUpgrade(verifiedUser.value)) {
        return authenticated;
    }
    const upgrade = await input.appAuthInbox.upgradeUserVerifier({
        ...input.identity,
        password: input.request.password,
        verifiedUser
    });
    if (upgrade.right === undefined) {
        // An old verifier keeps verifying, so a failed upgrade must not fail the login.
        return authenticated;
    }
    const upgraded = upgrade.right.outcome === 'upgraded'
        ? await readUpgradedUser(input.userRepository, verifiedUser, upgrade.right.passwordHash)
        : undefined;
    // A superseded upgrade means the row changed after this login verified it: verify once more against the current row.
    return upgraded === undefined ? await authenticateLogin(input) : toRegisteredUserIdentity(upgraded);
}

async function authenticateLogin(input: LoginInput): Promise<AuthenticatedUserIdentity | undefined> {
    return await authenticateAuthUser(input.request, {
        userRepository: input.userRepository,
        staticClients: input.staticClients,
        passwordDerivationAdmission: input.passwordDerivationAdmission
    });
}

/** The row counts as this login's verified row only while it carries the verifier the upgrade derived. */
async function readUpgradedUser(
    userRepository: AuthUserLoginRepository,
    verifiedUser: RuntimeStateEntryValue<PersistedAuthUser>,
    upgradedPasswordHash: string
): Promise<RuntimeStateEntryValue<PersistedAuthUser> | undefined> {
    const current = await userRepository.findByNormalizedUsernameEntry(verifiedUser.value.normalizedUsername);
    return current !== undefined &&
            current.value.status === 'active' &&
            current.value.clientId === verifiedUser.value.clientId &&
            current.value.passwordHash === upgradedPasswordHash
        ? current
        : undefined;
}
