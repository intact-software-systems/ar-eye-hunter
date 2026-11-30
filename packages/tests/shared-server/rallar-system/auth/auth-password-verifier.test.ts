import { describe, expect, it } from 'vitest';

import {
    AUTH_PASSWORD_ITERATIONS,
    computeAuthPasswordVerifierNeedsUpgrade,
    createAuthPasswordVerifier,
    createRandomAuthPasswordSalt,
    verifyAuthUserPassword
} from '@shared-server/rallar-system/auth/credentials/auth-password-verifier.ts';
import { prepareAuthUserRegistration } from '@shared-server/rallar-system/auth/login/prepare-auth-user-registration.ts';

import { createLegacyAuthPasswordVerifier } from './legacy-auth-password-verifier.ts';

describe('auth password verifier', () => {
    it('uses the OWASP 2026 PBKDF2-HMAC-SHA256 work factor for new verifiers', () => {
        expect(AUTH_PASSWORD_ITERATIONS).toBe(600_000);
    });

    it('registers a new user with a 600,000-iteration verifier that the password verifies', async () => {
        const user = await prepareAuthUserRegistration(
            { username: 'new-user', password: 'secret' },
            { clientId: 'client-1', capturedAtEpochMs: 1_234 }
        );

        expect(user.passwordAlgorithm).toBe('pbkdf2-sha256');
        expect(user.passwordIterations).toBe(600_000);
        await expect(verifyAuthUserPassword('secret', user)).resolves.toBe(true);
        await expect(verifyAuthUserPassword('wrong', user)).resolves.toBe(false);
    });

    it('still verifies a stored 120,000-iteration verifier with its recorded count', async () => {
        const legacy = await createLegacyAuthPasswordVerifier('secret');

        await expect(verifyAuthUserPassword('secret', legacy)).resolves.toBe(true);
        await expect(verifyAuthUserPassword('wrong', legacy)).resolves.toBe(false);
    });

    it('creates a fresh-salted verifier at the current count for an upgrade', async () => {
        const first = await createAuthPasswordVerifier('secret', createRandomAuthPasswordSalt());
        const second = await createAuthPasswordVerifier('secret', createRandomAuthPasswordSalt());

        expect(first.passwordIterations).toBe(600_000);
        expect(first.passwordSalt).not.toBe(second.passwordSalt);
        expect(first.passwordHash).not.toBe(second.passwordHash);
        await expect(verifyAuthUserPassword('secret', first)).resolves.toBe(true);
    });

    it('asks for an upgrade only below the current count', () => {
        expect(computeAuthPasswordVerifierNeedsUpgrade({ passwordIterations: 120_000 })).toBe(true);
        expect(computeAuthPasswordVerifierNeedsUpgrade({ passwordIterations: 599_999 })).toBe(true);
        expect(computeAuthPasswordVerifierNeedsUpgrade({ passwordIterations: 600_000 })).toBe(false);
        expect(computeAuthPasswordVerifierNeedsUpgrade({ passwordIterations: 1_000_000 })).toBe(false);
    });
});
