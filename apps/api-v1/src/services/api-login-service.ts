import type { AuthPasswordDerivationAdmission } from '@shared-server/rallar-system/auth/credentials/auth-password-derivation-admission.ts';
import { computeAuthPasswordVerifierNeedsUpgrade } from '@shared-server/rallar-system/auth/credentials/auth-password-verifier.ts';
import type { AppAuthInboxService } from '@shared-server/rallar-system/auth/inbox/app-auth-inbox-service.ts';
import type { AuthLoginTiming } from '@shared-server/rallar-system/auth/login/auth-login-timing.ts';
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
    readonly timing?: AuthLoginTiming;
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
    const current = await input.userRepository.findByNormalizedUsernameEntry(verifiedUser.value.normalizedUsername);
    if (upgrade.right === undefined && current?.entry.revision === verifiedUser.entry.revision) {
        // An old verifier keeps verifying, so an upgrade that failed without writing must not fail the login.
        return authenticated;
    }
    const upgradedHash = upgrade.right?.outcome === 'upgraded' ? upgrade.right.passwordHash : undefined;
    // Otherwise the row changed after this login verified it (a superseded upgrade, or a failed wait whose write
    // committed): it counts as verified only while it carries this upgrade's verifier, else verify once more.
    return current !== undefined && isUpgradedUser(current, verifiedUser, upgradedHash)
        ? toRegisteredUserIdentity(current)
        : await authenticateLogin(input);
}

async function authenticateLogin(input: LoginInput): Promise<AuthenticatedUserIdentity | undefined> {
    return await authenticateAuthUser(input.request, {
        timing: input.timing,
        userRepository: input.userRepository,
        staticClients: input.staticClients,
        passwordDerivationAdmission: input.passwordDerivationAdmission
    });
}

function isUpgradedUser(
    current: RuntimeStateEntryValue<PersistedAuthUser>,
    verifiedUser: RuntimeStateEntryValue<PersistedAuthUser>,
    upgradedPasswordHash: string | undefined
): boolean {
    return upgradedPasswordHash !== undefined &&
        current.value.status === 'active' &&
        current.value.clientId === verifiedUser.value.clientId &&
        current.value.passwordHash === upgradedPasswordHash;
}
