import { toSignInFailure } from '@shared-web/browser/auth/to-sign-in-failure.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { toError } from '@shared/resilience/to-error.ts';

export interface AccountEntry {
    readonly username: string;
    readonly password: string;
    readonly register: boolean;
    /** Read for a new account only. */
    readonly invitationCode: string;
}

/** Rejects with a message for the player when the server refuses the account. */
export async function signIn(entry: AccountEntry, signal?: AbortSignal): Promise<void> {
    const { username, password, register, invitationCode } = entry;
    const signedIn = register
        ? rallar.auth.registerAndLogin({ username, password, displayName: username, invitationCode }, { signal })
        : rallar.auth.login({ username, password }, { signal });
    await signedIn.catch((error) => {
        throw toSignInFailure(toError(error));
    });
}
