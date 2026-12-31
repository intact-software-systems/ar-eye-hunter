import { AuthMutationRejectedError, PASSWORD_RESET_CODE_REFUSAL } from '../mutation/auth-mutation-rejected-error.ts';
import { NO_PASSWORD_REFUSAL } from '../mutation/compute/compute-auth-password-replacement.ts';
import type { AuthUserRepository } from '../persistence/auth-user-repository.ts';
import { isPasswordResetAccepted } from '../persistence/persisted-password-reset.ts';
import type { AuthPasswordDerivationAdmission } from './auth-password-derivation-admission.ts';
import {
    createAuthPasswordVerifier,
    createRandomAuthPasswordSalt,
    verifyAuthUserPassword,
    type AuthPasswordVerifier
} from './auth-password-verifier.ts';

export namespace AuthPasswordProofs {
    export interface Dependencies {
        readonly users: Pick<
            AuthUserRepository,
            'findByClientId' | 'findByNormalizedUsername' | 'readPasswordResetEntry'
        >;
        readonly derivationAdmission: AuthPasswordDerivationAdmission;
        readonly nowEpochMs: () => number;
    }
}

/** What a caller must prove before a new password is taken. */
export class AuthPasswordProofs {
    private readonly dependencies: AuthPasswordProofs.Dependencies;

    constructor(dependencies: AuthPasswordProofs.Dependencies) {
        this.dependencies = dependencies;
    }

    /** Before a password is derived and before anything is queued; the transaction's own check decides. */
    async proveResetCode(normalizedUsername: string, codeDigest: string): Promise<void> {
        const { users, nowEpochMs } = this.dependencies;
        const clientId = (await users.findByNormalizedUsername(normalizedUsername))?.clientId;
        const reset = clientId === undefined ? undefined : (await users.readPasswordResetEntry(clientId)).value?.value;
        if (!isPasswordResetAccepted(reset, { codeDigest, atEpochMs: nowEpochMs() })) {
            throw new AuthMutationRejectedError(PASSWORD_RESET_CODE_REFUSAL, 403);
        }
    }

    async proveCurrentPassword(clientId: string, currentPassword: string): Promise<string> {
        const user = await this.dependencies.users.findByClientId(clientId);
        if (user === undefined) {
            throw new AuthMutationRejectedError(NO_PASSWORD_REFUSAL);
        }
        if (!await this.verify(currentPassword, user)) {
            throw new AuthMutationRejectedError('The current password is not right', 403);
        }
        return user.passwordHash;
    }

    async verify(password: string, verifier: AuthPasswordVerifier): Promise<boolean> {
        return await this.dependencies.derivationAdmission.admit(() => verifyAuthUserPassword(password, verifier));
    }

    async createVerifier(password: string): Promise<AuthPasswordVerifier> {
        return await this.dependencies.derivationAdmission.admit(() =>
            createAuthPasswordVerifier(password, createRandomAuthPasswordSalt())
        );
    }
}
