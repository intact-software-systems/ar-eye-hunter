import {
    useCallback,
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
                {!sharedScreen && <>Signed in as {account.username}</>}
                <button onClick={() => setAccount(undefined)}>Sign out</button>
            </p>
            {children(account, onUnauthorized)}
        </>
    );
}

interface AccountCredentialsProps extends IsolatedAccountDestination {
    readonly setAccount: (session: AuthSession) => void;
}
function AccountCredentials({ baseUrl, scope, setAccount }: AccountCredentialsProps) {
    const [status, setStatus] = useState('');
    const pending = useRef<AbortController | undefined>(undefined);
    useEffect(() => {
        const hide = () => {
            pending.current?.abort();
            setStatus('');
        };
        window.addEventListener('pagehide', hide);
        return () => {
            window.removeEventListener('pagehide', hide);
            pending.current?.abort();
        };
    }, []);
    function submit(form: HTMLFormElement) {
        if (status === 'Signing in…') {
            return;
        }
        const attempt = new AbortController();
        pending.current = attempt;
        setStatus('Signing in…');
        void signIn(form, { baseUrl, scope }, attempt.signal).then((session) => {
            if (!attempt.signal.aborted) {
                setAccount(session);
            }
        }).catch(() => {
            if (!attempt.signal.aborted) {
                setStatus('Could not sign in. Check your account and try again.');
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
                Username<input name="username" autoComplete="username" required />
            </label>
            <label>
                Password<input name="password" type="password" autoComplete="current-password" required />
            </label>
            <button disabled={status === 'Signing in…'}>Sign in</button>
            <p role="status">{status}</p>
        </form>
    );
}

async function signIn(form: HTMLFormElement, destination: IsolatedAccountDestination, lifetime: AbortSignal) {
    const values = new FormData(form);
    const request = { username: String(values.get('username')), password: String(values.get('password')) };
    form.reset();
    return signInIsolatedAccount(destination, request, AbortSignal.any([lifetime, AbortSignal.timeout(10000)]));
}
