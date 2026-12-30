import { toSignInFailure } from '@shared-web/browser/auth/to-sign-in-failure.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { toError } from '@shared/resilience/to-error.ts';

export interface AccountEntry {
    readonly username: string;
    readonly password: string;
    readonly register: boolean;
}

/** Rejects with a message for the player when the server refuses the account. */
export async function signIn({ username, password, register }: AccountEntry): Promise<void> {
    const signedIn = register
        ? rallar.auth.registerAndLogin({ username, password, displayName: username })
        : rallar.auth.login({ username, password });
    await signedIn.catch((error) => {
        throw toSignInFailure(toError(error));
    });
}
