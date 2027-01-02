import { needsInvitationCode, toSignInFailure } from '@shared-web/browser/auth/to-sign-in-failure.ts';
import type { RallarFacade } from '@shared-web/browser/rallar.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { useState, type SubmitEvent } from 'react';

interface SignInFormProps {
    readonly rallar: RallarFacade;
    /** Why the page asks again; null on a first visit. */
    readonly notice: string | null;
}

export function SignInForm({ rallar, notice }: SignInFormProps) {
    const [isBusy, setBusy] = useState(false);
    const [failure, setFailure] = useState(notice);
    const [asksCode, setAsksCode] = useState(false);

    const signIn = async (event: SubmitEvent<HTMLFormElement>) => {
        event.preventDefault();
        const isNew = event.nativeEvent.submitter?.getAttribute('value') === 'register';
        const fields = new FormData(event.currentTarget);
        const username = String(fields.get('username')).trim();
        const password = String(fields.get('password'));
        const invitationCode = String(fields.get('invitationCode') ?? '').trim();
        setBusy(true);
        setFailure(null);
        try {
            await (isNew
                ? rallar.auth.registerAndLogin({
                    username,
                    password,
                    displayName: username,
                    ...(invitationCode && { invitationCode })
                })
                : rallar.auth.login({ username, password }));
        }
        catch (error) {
            const refused = toSignInFailure(toError(error));
            setAsksCode((asked) => asked || needsInvitationCode(refused));
            setFailure(refused.message);
            setBusy(false);
        }
    };

    return (
        <form className="card" onSubmit={(event) => void signIn(event)}>
            <h2>Sign in to host a show</h2>
            <label htmlFor="username">Username</label>
            <input id="username" name="username" autoComplete="username" autoCapitalize="none" required />
            <label htmlFor="password">Password</label>
            <input id="password" name="password" type="password" autoComplete="current-password" required />
            {asksCode && (
                <>
                    <label htmlFor="invitation-code">Invitation code for a new account</label>
                    <input id="invitation-code" name="invitationCode" autoComplete="off" />
                </>
            )}
            {failure && <p className="failure" role="alert">{failure}</p>}
            <div className="actions">
                <button type="submit" value="login" disabled={isBusy}>Sign in</button>
                <button type="submit" value="register" className="quiet" disabled={isBusy}>Create account</button>
            </div>
        </form>
    );
}
