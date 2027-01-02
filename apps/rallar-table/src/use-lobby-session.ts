import { useEffect, useRef, useState } from 'react';

import { gameNightNavigation } from './game-night/game-night-navigation.ts';
import { leaveTable, resumeTable, startAccount, type TableRoom } from './table-room.ts';

interface LobbySession {
    /** The lobby is gone, and its table and guest session have been left. */
    closed(): void;
    /** The page already runs as a guest who cannot play at the private table. */
    refuseGuest(notice: string): void;
    setUser(user: string | undefined): void;
    setBusy(busy: boolean): void;
    setError(error: string): void;
    setTable(table: TableRoom): void;
}

export function useLobbySession({ closed, refuseGuest, setUser, setBusy, setError, setTable }: LobbySession) {
    const [lifetime] = useState(() => new AbortController());
    const pending = useRef<Promise<void> | undefined>(undefined);
    const current = useRef<TableRoom | undefined>(undefined);
    useEffect(() => {
        const unmounted = Promise.withResolvers<void>();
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
            await restoreVisit(signal, { refuseGuest, setError }, (table) => {
                current.current = table;
                setTable(table);
            });
            setBusy(false);
            await unmounted.promise;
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
        }).finally(closed);
        return () => {
            gameNightNavigation.rememberFriendTable(undefined);
            lifetime.abort();
            unmounted.resolve();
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

async function restoreVisit(
    signal: AbortSignal,
    { refuseGuest, setError }: Pick<LobbySession, 'refuseGuest' | 'setError'>,
    setTable: LobbySession['setTable']
) {
    const visit = gameNightNavigation.friendTable;
    if (visit) {
        const { left, right: table } = await resumeTable(visit, signal);
        signal.throwIfAborted();
        if (table) {
            setTable(table);
        }
        else {
            gameNightNavigation.rememberFriendTable(undefined);
            const refuse = visit.privateSeat ? refuseGuest : setError;
            refuse(left ?? '');
        }
    }
}
