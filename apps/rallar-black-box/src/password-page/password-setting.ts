import { normalizeApiBaseUrl } from '@shared-web/browser/api-client-config.ts';
import { isDefinitiveApiMutationFailure } from '@shared-web/browser/api/is-definitive-api-mutation-failure.ts';
import { changePasswordWithApi, resetPasswordWithApi } from '@shared-web/browser/auth/password-http-api.ts';
import { loginToApi, logoutFromApi } from '@shared-web/browser/auth/session-http-api.ts';
import type {
    AuthSession,
    ChangePasswordRequest,
    PasswordReplacedResponse,
    ResetPasswordRequest
} from '@shared/api/api-config.ts';
import { toError } from '@shared/resilience/to-error.ts';

const REQUEST_TIMEOUT_MS = 20_000;

export namespace PasswordSetting {
    export interface Input {
        readonly apiBaseUrl: string;
        readonly createId: () => string;
    }
    export interface Change extends ChangePasswordRequest {
        readonly username: string;
    }
    /** One input of the player. It keeps its ids, so a second press or a lost answer brings the first result. */
    export interface Attempt {
        readonly input: string;
        readonly requestId: string;
        readonly loginRequestId: string;
        /** Kept until the change has an answer: after a change whose answer was lost the old password signs in no more. */
        session: AuthSession | null;
    }
}

/** Sets a player's password, with a code or with the current one, outside the session that the browser may hold. */
export class PasswordSetting {
    private readonly apiBaseUrl: string;
    private readonly createId: () => string;
    private attempt: PasswordSetting.Attempt | null = null;

    constructor({ apiBaseUrl, createId }: PasswordSetting.Input) {
        this.apiBaseUrl = normalizeApiBaseUrl(apiBaseUrl);
        this.createId = createId;
    }

    async reset(request: ResetPasswordRequest): Promise<PasswordReplacedResponse> {
        const { requestId } = this.getAttempt(JSON.stringify(request));
        return await resetPasswordWithApi(request, this.toOptions(requestId, null), this.apiBaseUrl);
    }

    async change(
        { username, currentPassword, newPassword }: PasswordSetting.Change
    ): Promise<PasswordReplacedResponse> {
        const attempt = this.getAttempt(JSON.stringify([username, currentPassword, newPassword]));
        const session = attempt.session ??= await loginToApi(
            { username, password: currentPassword },
            this.toOptions(attempt.loginRequestId, null),
            this.apiBaseUrl
        );
        try {
            const replaced = await changePasswordWithApi(
                { currentPassword, newPassword },
                this.toOptions(attempt.requestId, session),
                this.apiBaseUrl
            );
            await this.endAttempt(session);
            return replaced;
        }
        catch (error) {
            if (isDefinitiveApiMutationFailure(toError(error))) {
                await this.endAttempt(session);
            }
            throw error;
        }
    }

    private getAttempt(input: string): PasswordSetting.Attempt {
        if (this.attempt?.input !== input) {
            this.attempt = { input, requestId: this.createId(), loginRequestId: this.createId(), session: null };
        }
        return this.attempt;
    }

    private async endAttempt(session: AuthSession): Promise<void> {
        this.attempt = null;
        try {
            await logoutFromApi(this.toOptions(this.createId(), session), this.apiBaseUrl);
        }
        catch (error) {
            // The password has its answer already, and the page kept this session nowhere.
            console.warn('The sign-out after the password change failed', error);
        }
    }

    private toOptions(requestId: string, authSession: AuthSession | null) {
        return { requestId, authSession, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) };
    }
}
