import { useEffect, useRef, useState } from 'react';

import type { Either } from '@shared/resilience/Either.ts';

import { gameNightNavigation } from './game-night/game-night-navigation.ts';
import type { HeldTable } from './kept-table/held-table.ts';
import { resumeTable } from './kept-table/resume-table.ts';
import { friendPlayLock } from './online/friend-play-lock.ts';
import { holdFriendPlay } from './online/hold-friend-play.ts';
import { startAccount, type TableRoom } from './table-room.ts';

interface LobbySession {
    readonly held: HeldTable;
    /** The lobby is gone, and its table and guest session have been left. */
    closed(): void;
    setUser(user: string | undefined): void;
    setBusy(busy: boolean): void;
    setError(error: string): void;
    /** Shows the table, or says why there is none. */
    open(opened: Either<string, TableRoom>): void;
}

export function useLobbySession({ held, closed, setUser, setBusy, setError, open }: LobbySession) {
    const [lifetime] = useState(() => new AbortController());
    const pending = useRef<Promise<void> | undefined>(undefined);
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
            const visit = gameNightNavigation.friendTable;
            if (visit) {
                open(await resumeTable(visit, signal));
            }
            setBusy(false);
            await unmounted.promise;
            await pending.current;
            await held.leave();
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
    return { lifetime, pending };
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
    await navigator.locks.request(friendPlayLock, { ifAvailable: true }, (lock) => {
        if (signal.aborted) {
            return;
        }
        if (lock) {
            return holdFriendPlay(holdSession);
        }
        setError('Friend play is already open in another tab. Waiting for it to close.');
        return navigator.locks.request(friendPlayLock, { signal }, () => holdFriendPlay(holdSession));
    });
}
