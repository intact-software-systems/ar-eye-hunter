import {
    useEffect,
    useRef,
    useState
} from 'react';

import { toError } from '@shared/resilience/to-error.ts';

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

export function useLobby() {
    const [user, setUser] = useState<string>();
    const [busy, setBusy] = useState(true);
    const [error, setError] = useState('');
    const [table, setTable] = useState<TableRoom>();
    const { lifetime, pending, current } = useLobbySession(setUser, setBusy, setError);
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

    function enter(request: FormData | TableRoom['game']) {
        run(
            async (signal) => {
                const result = request instanceof FormData
                    ? await joinTable(request, signal)
                    : await createTable(request, signal);
                current.current = result.right;
                if (!signal.aborted) {
                    setError(result.left ?? '');
                    setTable(result.right);
                }
            },
            request instanceof FormData
                ? 'Check the table link and code. The code may have expired or the table may be full.'
                : 'Could not create the table. Try again.'
        );
    }

    function login(form: FormData, register: boolean) {
        run(async (signal) => {
            const username = await authenticate(form, register, signal);
            if (!signal.aborted) {
                setUser(username);
            }
        }, 'Check your username and password or try another username.');
    }

    function signOut() {
        run(async (signal) => {
            await logout(signal);
            if (!signal.aborted) {
                setUser(undefined);
            }
        }, 'Sign out failed.');
    }
    return { user, busy, error, table, enter, login, signOut };
}

function useLobbySession(
    setUser: (user: string | undefined) => void,
    setBusy: (busy: boolean) => void,
    setError: (error: string) => void
) {
    const [lifetime] = useState(() => new AbortController());
    const pending = useRef<Promise<void> | undefined>(undefined);
    const current = useRef<TableRoom | undefined>(undefined);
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
                const username = await startAccount(lifetime.signal);
                if (lifetime.signal.aborted) {
                    return;
                }
                setUser(username);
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
    return { lifetime, pending, current };
}
