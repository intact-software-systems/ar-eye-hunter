import {
    useCallback,
    useContext,
    useEffect,
    useRef,
    useState,
    type ReactNode
} from 'react';

import {
    signInIsolatedAccount,
    signOutIsolatedAccount,
    type IsolatedAccountDestination
} from '@shared-web/browser/auth/isolated-account.ts';
import type { AuthSession } from '@shared/api/api-config.ts';

import { GameMessagesContext } from '../temporary-game/game-messages.ts';

interface AccountSignInProps extends IsolatedAccountDestination {
    readonly suspended?: boolean;
    readonly sharedScreen?: true;
    readonly children: (session: AuthSession, onUnauthorized: (rejected: AuthSession) => void) => ReactNode;
}

export function AccountSignIn(props: AccountSignInProps) {
    const { baseUrl, scope } = props;
    return <AccountForm key={JSON.stringify([baseUrl, scope.applicationId, scope.workspaceId])} {...props} />;
}

function AccountForm({ baseUrl, scope, children, sharedScreen, suspended }: AccountSignInProps) {
    const text = useContext(GameMessagesContext);
    const [account, setAccount] = useState<AuthSession>();
    const onUnauthorized = useCallback((rejected: AuthSession) => {
        setAccount((current) => current === rejected ? undefined : current);
    }, []);

    useEffect(() => {
        if (!account) {
            return;
        }
        const hide = () => setAccount(undefined);
        window.addEventListener('pagehide', hide);
        return () => {
            window.removeEventListener('pagehide', hide);
            void signOutIsolatedAccount(baseUrl, account);
        };
    }, [baseUrl, account]);
    if (suspended) {
        return null;
    }
    if (!account) {
        return <AccountCredentials baseUrl={baseUrl} scope={scope} setAccount={setAccount} />;
    }
    return (
        <>
            <p>
                {!sharedScreen && text.signedIn(account.username)}
                <button onClick={() => setAccount(undefined)}>{text.signOut}</button>
            </p>
            {children(account, onUnauthorized)}
        </>
    );
}

interface AccountCredentialsProps extends IsolatedAccountDestination {
    readonly setAccount: (session: AuthSession) => void;
}
function AccountCredentials({ baseUrl, scope, setAccount }: AccountCredentialsProps) {
    const text = useContext(GameMessagesContext);
    const [status, setStatus] = useState<'signingIn' | 'signInFailed'>();
    const pending = useRef<AbortController | undefined>(undefined);
    useEffect(() => {
        const hide = () => {
            pending.current?.abort();
            setStatus(undefined);
        };
        window.addEventListener('pagehide', hide);
        return () => {
            window.removeEventListener('pagehide', hide);
            pending.current?.abort();
        };
    }, []);
    function submit(form: HTMLFormElement) {
        if (status === 'signingIn') {
            return;
        }
        const attempt = new AbortController();
        pending.current = attempt;
        setStatus('signingIn');
        void signIn(form, { baseUrl, scope }, attempt.signal).then((session) => {
            if (!attempt.signal.aborted) {
                setAccount(session);
            }
        }).catch(() => {
            if (!attempt.signal.aborted) {
                setStatus('signInFailed');
            }
        });
    }
    return (
        <form
            onSubmit={(event) => {
                event.preventDefault();
                submit(event.currentTarget);
            }}
        >
            <label>
                {text.username}
                <input name="username" autoComplete="username" required />
            </label>
            <label>
                {text.password}
                <input name="password" type="password" autoComplete="current-password" required />
            </label>
            <button disabled={status === 'signingIn'}>{text.signIn}</button>
            <p role="status">{status && text[status]}</p>
        </form>
    );
}

async function signIn(form: HTMLFormElement, destination: IsolatedAccountDestination, lifetime: AbortSignal) {
    const values = new FormData(form);
    const request = { username: String(values.get('username')), password: String(values.get('password')) };
    form.reset();
    return signInIsolatedAccount(destination, request, AbortSignal.any([lifetime, AbortSignal.timeout(10000)]));
}
