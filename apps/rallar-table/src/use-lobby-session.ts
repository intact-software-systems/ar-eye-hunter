import { useEffect, useRef, useState } from 'react';
import { leaveTable, startAccount, type TableRoom } from './table-room.ts';
export function useLobbySession(
    setUser: (user: string | undefined) => void,
    setBusy: (busy: boolean) => void,
    setError: (error: string) => void
) {
    const [lifetime] = useState(() => new AbortController());
    const pending = useRef<Promise<void> | undefined>(undefined);
    const current = useRef<TableRoom | undefined>(undefined);
    useEffect(() => {
        const closed = Promise.withResolvers<void>();
        const { signal } = lifetime;
        async function holdSession() {
            if (signal.aborted) {
                return;
            }
            setError('');
            const username = await startAccount(signal);
            if (signal.aborted) {
                return;
            }
            setUser(username);
            setBusy(false);
            await closed.promise;
            await pending.current;
            if (current.current) {
                await leaveTable(current.current);
            }
        }

        void requestSession(signal, setError, holdSession).catch((cause) => {
            if (signal.aborted && cause === signal.reason) {
                return;
            }
            if (signal.aborted) {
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

async function requestSession(
    signal: AbortSignal,
    setError: (error: string) => void,
    holdSession: () => Promise<void>
) {
    if (!navigator.locks) {
        setError('Friend play needs a secure browser connection with Web Locks.');
        return;
    }
    const name = 'rallar-table:online';
    await navigator.locks.request(name, { ifAvailable: true }, (lock) => {
        if (signal.aborted) {
            return;
        }
        if (lock) {
            return holdSession();
        }
        setError('Friend play is already open in another tab. Waiting for it to close.');
        return navigator.locks.request(name, { signal }, holdSession);
    });
}
