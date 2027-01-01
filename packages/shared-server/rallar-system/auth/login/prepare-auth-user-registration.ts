import type { RegisterRequest } from '@shared/api/api-config.ts';

import {
    createAuthPasswordVerifier,
    createRandomAuthPasswordSalt,
    toSeededAuthPasswordSalt,
    type AuthPasswordVerifier
} from '../credentials/auth-password-verifier.ts';
import { normalizeAuthUsername } from '../credentials/normalize-auth-username.ts';
import type { PersistedAuthUser } from '../persistence/persisted-auth-user.ts';
import type { LoginClientData } from './authenticate-auth-user.ts';

const USERNAME_PATTERN = /^[a-zA-Z0-9._-]+$/;

export interface PreparedAuthUserRegistration extends AuthPasswordVerifier {
    readonly username: string;
    readonly normalizedUsername: string;
    readonly displayName: string | null;
    readonly roles: readonly string[];
    readonly status: 'active';
}

export async function prepareAuthUserRegistration(
    request: RegisterRequest,
    facts: Readonly<{
        clientId: string;
        capturedAtEpochMs: number;
        passwordSaltSeed?: string;
    }>,
    staticClients: readonly LoginClientData[] = []
): Promise<PersistedAuthUser> {
    const prepared = await prepareAuthUserRegistrationVerifier(
        request,
        { passwordSaltSeed: facts.passwordSaltSeed },
        staticClients
    );
    return materializeAuthUserRegistration(prepared, facts);
}

export async function prepareAuthUserRegistrationVerifier(
    request: RegisterRequest,
    facts: Readonly<{ passwordSaltSeed?: string; }>,
    staticClients: readonly LoginClientData[] = []
): Promise<PreparedAuthUserRegistration> {
    const username = validateUsername(request.username);
    const normalizedUsername = normalizeAuthUsername(username);
    validatePassword(request.password);
    if (staticClients.some((client) => normalizeAuthUsername(client.username) === normalizedUsername)) {
        throw Object.assign(new Error(`Auth user already exists: ${username}`), {
            code: 'auth-user-exists',
            status: 409
        });
    }
    const salt = facts.passwordSaltSeed === undefined
        ? createRandomAuthPasswordSalt()
        : await toSeededAuthPasswordSalt(facts.passwordSaltSeed);
    return {
        username,
        normalizedUsername,
        displayName: validateDisplayName(request.displayName) ?? null,
        ...(await createAuthPasswordVerifier(request.password, salt)),
        roles: ['member'],
        status: 'active'
    };
}

export function materializeAuthUserRegistration(
    prepared: PreparedAuthUserRegistration,
    facts: Readonly<{ clientId: string; capturedAtEpochMs: number; }>
): PersistedAuthUser {
    return {
        clientId: facts.clientId,
        ...prepared,
        createdAtEpochMs: facts.capturedAtEpochMs,
        updatedAtEpochMs: facts.capturedAtEpochMs
    };
}

function validateUsername(username: string): string {
    const trimmed = username?.trim();
    if (!trimmed) {
        throw new TypeError('Username is required');
    }
    if (trimmed.length > 64) {
        throw new TypeError('Username must be 64 characters or fewer');
    }
    if (!USERNAME_PATTERN.test(trimmed)) {
        throw new TypeError(
            'Username may only contain letters, numbers, dots, underscores, and dashes'
        );
    }
    return trimmed;
}

/** The rules for every new password. */
export function validatePassword(password: string): void {
    if (!password || password.length === 0) {
        throw new TypeError('Password is required');
    }
    if (password.length > 1024) {
        throw new TypeError('Password must be 1024 characters or fewer');
    }
}

function validateDisplayName(displayName: string | undefined): string | undefined {
    const trimmed = displayName?.trim();
    if (!trimmed) {
        return undefined;
    }
    if (trimmed.length > 128) {
        throw new TypeError('Display name must be 128 characters or fewer');
    }
    return trimmed;
}
