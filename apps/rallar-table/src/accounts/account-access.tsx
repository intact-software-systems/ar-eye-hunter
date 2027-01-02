import { FORGOTTEN_PASSWORD_HINT } from '@shared-web/browser/auth/forgotten-password-hint.ts';
import { takeAccountInvitationCode } from '@shared-web/browser/auth/take-account-invitation-code.ts';

import { gameNightNavigation } from '../game-night/game-night-navigation.ts';
import type { useLobby } from '../use-lobby.ts';

export function AccountAccess(
    { lobby, optional }: { readonly lobby: ReturnType<typeof useLobby>; readonly optional: boolean; }
) {
    const { user, table, login, asksInvitationCode, signOut } = lobby;
    const isTableWaiting = gameNightNavigation.friendTable !== undefined;
    return (
        <>
            {!user && !table && (optional && !isTableWaiting
                ? (
                    <details open={!!takeAccountInvitationCode()}>
                        <summary>Use a Rallar account</summary>
                        <Account login={login} asksInvitationCode={asksInvitationCode} />
                    </details>
                )
                : <Account login={login} asksInvitationCode={asksInvitationCode} />)}
            {user && !table?.temporary && (
                <div className="account">
                    Signed in as {user}
                    {!table && <button className="link" onClick={signOut}>Sign out</button>}
                </div>
            )}
        </>
    );
}

interface AccountProps {
    readonly login: (form: FormData, register: boolean) => void;
    readonly asksInvitationCode: boolean;
}

function Account({ login, asksInvitationCode }: AccountProps) {
    const linkedCode = takeAccountInvitationCode();
    return (
        <form
            onSubmit={(event) => {
                event.preventDefault();
                login(
                    new FormData(event.currentTarget),
                    (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'register'
                );
            }}
        >
            <label>
                Username<input name="username" autoComplete="username" required />
            </label>
            <label>
                Password<input name="password" type="password" autoComplete="current-password" required />
            </label>
            {(asksInvitationCode || linkedCode) && (
                <label>
                    Invitation code, for a new account<input
                        name="invitationCode"
                        defaultValue={linkedCode}
                        maxLength={128}
                        autoComplete="off"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                    />
                </label>
            )}
            <button className="primary">Sign in</button>
            <button value="register">Create account</button>
            <p>{FORGOTTEN_PASSWORD_HINT}</p>
        </form>
    );
}
