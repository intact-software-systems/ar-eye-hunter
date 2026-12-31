/** One answer for a wrong, used or late code and for an account without one, so it says nothing about the account. */
export const PASSWORD_RESET_CODE_REFUSAL = 'The username or the code is not right, or the code no longer works';

export class AuthMutationRejectedError extends Error {
    readonly code = 'auth-mutation-rejected';

    readonly status: number;

    constructor(
        message: string,
        status = 409
    ) {
        super(message);
        this.status = status;
        this.name = 'AuthMutationRejectedError';
    }
}
