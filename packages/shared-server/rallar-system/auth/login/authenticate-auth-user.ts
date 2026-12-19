import type { LoginRequest } from '@shared/api/api-config.ts';

import type { RuntimeStateEntryValue } from '../../../runtime-state/runtime-state-json-store.ts';
import type { AuthPasswordDerivationAdmission } from '../credentials/auth-password-derivation-admission.ts';
import { verifyAuthUserPassword } from '../credentials/auth-password-verifier.ts';
import { normalizeAuthUsername } from '../credentials/normalize-auth-username.ts';
import type { AuthSessionAuthority } from '../mutation/auth-mutation-contracts.ts';
import type { PersistedAuthUser } from '../persistence/persisted-auth-user.ts';

import type { AuthLoginTiming } from './auth-login-timing.ts';

export interface AuthenticatedUserIdentity {
    readonly clientId: string;
    readonly username: string;
    readonly authority: AuthSessionAuthority;
    /** The stored row a registered user's password verified against; a static client has none. */
    readonly verifiedUser: RuntimeStateEntryValue<PersistedAuthUser> | undefined;
}

export interface LoginClientData {
    readonly clientId: string;
    readonly username: string;
    readonly password: string;
}

export interface AuthUserLoginRepository {
    findByNormalizedUsernameEntry(
        normalizedUsername: string
    ): Promise<RuntimeStateEntryValue<PersistedAuthUser> | undefined>;
}

export interface LoginAuthUserOptions {
    readonly timing?: AuthLoginTiming;
    readonly userRepository: AuthUserLoginRepository;
    readonly staticClients?: readonly LoginClientData[];
    /** Only a registered user's proof derives a password; a static client takes no slot. */
    readonly passwordDerivationAdmission: AuthPasswordDerivationAdmission;
}

export async function authenticateAuthUser(
    loginRequest: LoginRequest,
    options: LoginAuthUserOptions
): Promise<AuthenticatedUserIdentity | undefined> {
    const normalizedUsername = normalizeAuthUsername(loginRequest.username);
    const { timing } = options;
    timing?.enter('lookupMs');
    const registeredUser = await options.userRepository.findByNormalizedUsernameEntry(normalizedUsername);
    if (!registeredUser) {
        timing?.enter('otherMs');
        return authenticateStaticClient(loginRequest, options.staticClients ?? []);
    }
    if (registeredUser.value.status !== 'active') {
        return undefined;
    }
    timing?.enter('admissionMs');
    const verified = await options.passwordDerivationAdmission.admit(() => {
        timing?.enter('verificationMs');
        return verifyAuthUserPassword(loginRequest.password, registeredUser.value);
    });
    timing?.enter('otherMs');
    return verified ? toRegisteredUserIdentity(registeredUser) : undefined;
}

/** The caller has verified the password against this exact row; the session authority pins its revision. */
export function toRegisteredUserIdentity(
    verifiedUser: RuntimeStateEntryValue<PersistedAuthUser>
): AuthenticatedUserIdentity {
    return {
        clientId: verifiedUser.value.clientId,
        username: verifiedUser.value.username,
        authority: {
            kind: 'registered-user',
            clientId: verifiedUser.value.clientId,
            normalizedUsername: verifiedUser.value.normalizedUsername,
            userRevision: verifiedUser.entry.revision
        },
        verifiedUser
    };
}

function authenticateStaticClient(
    loginRequest: LoginRequest,
    staticClients: readonly LoginClientData[]
): AuthenticatedUserIdentity | undefined {
    const normalizedUsername = normalizeAuthUsername(loginRequest.username);
    for (const client of staticClients) {
        if (
            normalizeAuthUsername(client.username) === normalizedUsername &&
            client.password === loginRequest.password
        ) {
            return {
                clientId: client.clientId,
                username: client.username,
                authority: {
                    kind: 'static-client',
                    clientId: client.clientId,
                    normalizedUsername
                },
                verifiedUser: undefined
            };
        }
    }
    return undefined;
}
