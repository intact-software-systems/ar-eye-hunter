import { toError } from '@shared/resilience/to-error.ts';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import {
    accessFailure,
    authenticate,
    createTable,
    joinTable,
    leaveTable,
    logout,
    startAccount,
    type TableRoom
} from './table-room.ts';

interface LobbyProps {
    readonly title?: string;
    readonly link: string;
    readonly leave: () => void;
    readonly renderMatch: (room: TableRoom, leave: () => void) => ReactNode;
}

export function FriendLobby(props: LobbyProps) {
    const [user, setUser] = useState<string>();
    const [busy, setBusy] = useState(true);
    const [error, setError] = useState('');
    const [table, setTable] = useState<TableRoom>();
    const [ready, setReady] = useState(false);
    const [lifetime] = useState(() => new AbortController());
    const pending = useRef<Promise<void> | undefined>(undefined);
    const current = useRef<TableRoom | undefined>(undefined);
    function run(action: (signal: AbortSignal) => Promise<void>, message: string) {
        const { signal } = lifetime;
        setError('');
        setBusy(true);
        pending.current = action(signal)
            .catch((cause) => {
                if (!signal.aborted) {
                    setError(accessFailure(toError(cause), message));
                }
            })
            .finally(() => {
                if (!signal.aborted) {
                    setBusy(false);
                }
            });
    }
    useEffect(() => {
        const closed = Promise.withResolvers<void>();
        async function holdSession() {
            if (!navigator.locks) {
                setError('Friend play needs a secure browser connection with Web Locks.');
                return;
            }
            await navigator.locks.request('rallar-table:online', { ifAvailable: true }, async (lock) => {
                if (lifetime.signal.aborted) {
                    return;
                }
                if (!lock) {
                    setError('Friend play is already open in another tab. Return there or play the computer here.');
                    return;
                }
                setUser(await startAccount(lifetime.signal));
                if (lifetime.signal.aborted) {
                    return;
                }
                setBusy(false);
                await closed.promise;
                await pending.current;
                if (current.current) {
                    await leaveTable(current.current);
                }
            });
        }
        void holdSession().catch(() => {
            if (lifetime.signal.aborted) {
                console.warn('Table cleanup interrupted');
            }
            else {
                setError('Cannot reach Rallar. Return to the library to play locally.');
            }
        });
        return () => {
            lifetime.abort();
            closed.resolve();
        };
    }, [lifetime]);
    function enter(request: FormData | string) {
        run(
            async (signal) => {
                const joined = typeof request === 'string'
                    ? await createTable(request, signal)
                    : await joinTable(request, signal);
                current.current = joined;
                if (!signal.aborted) {
                    setTable(joined);
                }
            },
            typeof request === 'string'
                ? 'Could not create the table. Try again.'
                : 'Check the table link and code. The code may have expired or the table may be full.'
        );
    }
    if (ready && table) {
        return props.renderMatch(table, props.leave);
    }
    return (
        <main className="page lobby">
            <button className="link back" onClick={props.leave}>← Game library</button>
            <h1>Play a friend</h1>
            <p>
                Casual {props.title ?? 'play'} · Your host’s browser runs the game. Keep it open or the match will end.
            </p>
            {error && <p role="alert">{error}</p>}
            <fieldset disabled={busy}>
                {user
                    ? (
                        <>
                            <div className="account">
                                Signed in as {user}
                                {!table && (
                                    <button
                                        className="link"
                                        onClick={() =>
                                            void run(async (signal) => {
                                                await logout(signal);
                                                setUser(undefined);
                                            }, 'Sign out failed.')}
                                    >
                                        Sign out
                                    </button>
                                )}
                            </div>
                            {table
                                ? <Waiting table={table} ready={() => setReady(true)} />
                                : <ChooseTable title={props.title} link={props.link} enter={enter} />}
                        </>
                    )
                    : (
                        <Account
                            login={(form, register) =>
                                run(
                                    async (signal) => setUser(await authenticate(form, register, signal)),
                                    'Check your username and password or try another username.'
                                )}
                        />
                    )}
            </fieldset>
        </main>
    );
}

function Account({ login }: { readonly login: (form: FormData, register: boolean) => void; }) {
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
            <button className="primary">Sign in</button>
            <button value="register">Create account</button>
        </form>
    );
}

function ChooseTable(
    { link, enter, title }: {
        readonly link: string;
        readonly enter: (request: FormData | string) => void;
        readonly title?: string;
    }
) {
    return (
        <>
            {title && (
                <>
                    <button className="primary" onClick={() => enter(title)}>Create table</button>
                    <h2>Or join a table</h2>
                </>
            )}
            <form
                onSubmit={(event) => {
                    event.preventDefault();
                    enter(new FormData(event.currentTarget));
                }}
            >
                <label>
                    Table link<input type="url" name="link" defaultValue={link} required />
                </label>
                <label>
                    Join code<input name="code" autoComplete="off" required />
                </label>
                <button>Join table</button>
            </form>
        </>
    );
}

function Waiting({ table, ready }: { readonly table: TableRoom; readonly ready: () => void; }) {
    return (
        <>
            {table.invitation
                ? (
                    <>
                        <h2>Share with one friend</h2>
                        <p>Send the link and the code separately, then select Ready.</p>
                        <label>
                            Table link<input
                                readOnly
                                onFocus={(event) => event.target.select()}
                                value={table.invitation.link}
                            />
                        </label>
                        <label>
                            Join code<input
                                readOnly
                                onFocus={(event) => event.target.select()}
                                value={table.invitation.code}
                            />
                        </label>
                    </>
                )
                : <h2>You’re at the table</h2>}
            <button className="primary" onClick={ready}>Ready</button>
        </>
    );
}
