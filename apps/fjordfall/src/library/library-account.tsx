import {
    useEffect,
    useRef,
    useState,
    type FormEvent
} from 'react';

import { FORGOTTEN_PASSWORD_HINT } from '@shared-web/browser/auth/forgotten-password-hint.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { InvitationCodeField } from '../account/invitation-code-field.tsx';
import { signIn } from '../account/sign-in.ts';
import { useSignInFailure } from '../account/use-sign-in-failure.ts';
import { AccountCopies } from './account-copies.tsx';
import { CloudLibrary } from './cloud-library.ts';
import type { LibraryActions } from './collection/library-panel.tsx';
import type { LibraryVersion } from './library-version.ts';
import { RallarStorage } from './rallar-storage.ts';

interface AccountProps {
    readonly actions: LibraryActions;
    readonly versions: LibraryVersion[];
    readonly setAccount: (active: boolean) => void;
}
interface Account {
    readonly cloud: CloudLibrary;
    readonly name: string;
    readonly sessionId: string;
}

export function LibraryAccount(props: AccountProps) {
    const { open, setOpen, busy, account, failure, login, logout } = useAccountSession(props);
    if (!open) {
        return (
            <button disabled={busy || props.actions.studio.snapshot().busy} onClick={() => setOpen(true)}>
                Library account
            </button>
        );
    }
    if (!account) {
        return <SignInForm busy={busy || props.actions.studio.snapshot().busy} {...{ failure, login }} />;
    }
    return (
        <section>
            <div className="row">
                <strong>{account.name}</strong>
                <button onClick={logout}>Sign out</button>
            </div>
            <AccountCopies actions={props.actions} versions={props.versions} cloud={account.cloud} />
        </section>
    );
}
function useAccountSession(props: AccountProps) {
    const [open, setOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const failure = useSignInFailure();
    const [account, setLogin] = useState<Account>();
    const active = useAccountLifetime(account, props.actions);
    async function login(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        setBusy(true);
        props.setAccount(true);
        props.actions.message('');
        failure.clear();
        try {
            const session = await openSession(form);
            if (!session || !active.current) {
                await leave();
                failure.show(new Error('Sign-in failed. Check your connection.'));
                return;
            }
            setLogin({
                sessionId: session.sessionId,
                name: session.username,
                cloud: new CloudLibrary(new RallarStorage(session), session.clientId)
            });
        }
        catch (error) {
            await leave();
            failure.show(toError(error));
        }
        finally {
            setBusy(false);
        }
    }
    async function logout() {
        account?.cloud.close();
        setOpen(false);
        setLogin(undefined);
        await leave();
    }
    async function leave() {
        setBusy(true);
        try {
            await disconnect();
        }
        catch {
            props.actions.message('Sign-out could not be confirmed.');
        }
        finally {
            setBusy(false);
            props.setAccount(false);
        }
    }

    return { open, setOpen, busy, account, failure, login, logout };
}
function useAccountLifetime(account: Account | undefined, actions: LibraryActions) {
    const active = useRef(true);
    useEffect(() => {
        active.current = true;
        return () => {
            active.current = false;
        };
    }, []);
    useEffect(() => () => {
        if (account && !active.current && rallar.session()?.sessionId === account.sessionId) {
            void disconnect().catch(() => actions.studio.message('Library signed out locally. Check your connection.'));
        }
    }, [account]);
    return active;
}
interface SignInFormProps {
    readonly busy: boolean;
    readonly failure: ReturnType<typeof useSignInFailure>;
    readonly login: (event: FormEvent<HTMLFormElement>) => void;
}
function SignInForm({ busy, failure, login }: SignInFormProps) {
    const [create, register] = useState(false);
    return (
        <form onSubmit={login}>
            <label>
                Account username<input required name="username" autoComplete="username" />
            </label>
            <label>
                Account password<input required name="password" type="password" autoComplete="current-password" />
            </label>
            <label>
                New account<input
                    type="checkbox"
                    name="register"
                    checked={create}
                    onChange={(event) => register(event.target.checked)}
                />
            </label>
            {create
                ? <InvitationCodeField asked={failure.asksInvitationCode} />
                : <small>{FORGOTTEN_PASSWORD_HINT}</small>}
            {failure.message && <p role="alert">{failure.message}</p>}
            <button disabled={busy}>Sign in</button>
        </form>
    );
}
async function openSession(form: FormData) {
    await signIn({
        username: String(form.get('username')).trim(),
        password: String(form.get('password')),
        register: form.has('register'),
        invitationCode: String(form.get('invitationCode') ?? '').trim()
    });
    const started = await rallar.start({ connect: true, refreshRooms: false, refreshPeople: false });
    return started.connected ? started.session : undefined;
}
async function disconnect() {
    try {
        if (rallar.session()) {
            await rallar.auth.logout();
        }
    }
    finally {
        await rallar.disconnect();
    }
}
