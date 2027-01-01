import { useEffect, useRef, useState } from 'react';

import { hasApiErrorStatus } from '@shared-web/browser/api/http-error.ts';

import { gameNightNavigation } from './game-night/game-night-navigation.ts';
import { leaveTable, resumeTable, startAccount, type TableRoom } from './table-room.ts';

interface LobbySession {
    /** Settles once the player leaves the lobby, which also shows how their table ended. */
    readonly left: Promise<void>;
    setUser(user: string | undefined): void;
    setBusy(busy: boolean): void;
    setError(error: string): void;
    setTable(table: TableRoom): void;
}

export function useLobbySession({ left, setUser, setBusy, setError, setTable }: LobbySession) {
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
            await restoreVisit(signal, setError, (table) => {
                current.current = table;
                setTable(table);
            });
            setBusy(false);
            await closed.promise;
            await pending.current;
            if (current.current) {
                const table = current.current;
                try {
                    await leaveTable(table);
                }
                finally {
                    if (table.temporary) {
                        // The reload restores the stored login, and would take away the reason a table ended.
                        void left.then(() => gameNightNavigation.returnToLibrary(false));
                    }
                }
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
            gameNightNavigation.rememberFriendTable(undefined);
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

async function restoreVisit(
    signal: AbortSignal,
    setError: LobbySession['setError'],
    setTable: LobbySession['setTable']
) {
    const visit = gameNightNavigation.friendTable;
    if (visit) {
        const table = await resumeTable(visit, signal).catch((error) => {
            if (
                !signal.aborted && error instanceof Error &&
                [403, 404, 410].some((status) => hasApiErrorStatus(error, status))
            ) {
                return undefined;
            }
            throw error;
        });
        signal.throwIfAborted();
        if (table) {
            setTable(table);
        }
        else {
            gameNightNavigation.rememberFriendTable(undefined);
            setError('Cannot resume this table. Please join again.');
        }
    }
}
