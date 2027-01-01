import { useEffect, useRef, useState } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';

import { gameNightNavigation } from './game-night/game-night-navigation.ts';
import { forgetRoomVisit } from './game-night/game-night-visits.ts';
import { resolveKeptBoard } from './kept-table/kept-table.ts';
import { leaveTable, resumeTable, startAccount, type TableRoom } from './table-room.ts';

/** The table of this lobby, and what becomes of it when the player leaves the page. */
export interface HeldTable {
    readonly table: TableRoom;
    readonly onLeave: 'close' | 'keep' | 'ended';
}

/** A player who continues a kept game keeps it also when they leave before its board is there. */
export function toHeldTable(table: TableRoom): HeldTable {
    return { table, onLeave: table.resuming && resolveKeptBoard(table.game) ? 'keep' : 'close' };
}

interface LobbySession {
    /** The lobby is gone, and its table and guest session have been left. */
    closed(): void;
    setUser(user: string | undefined): void;
    setBusy(busy: boolean): void;
    setError(error: string): void;
    setTable(table: TableRoom): void;
}

export function useLobbySession({ closed, setUser, setBusy, setError, setTable }: LobbySession) {
    const [lifetime] = useState(() => new AbortController());
    const pending = useRef<Promise<void> | undefined>(undefined);
    const current = useRef<HeldTable | undefined>(undefined);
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
            await restoreVisit(signal, setError, (table) => {
                current.current = toHeldTable(table);
                setTable(table);
            });
            setBusy(false);
            await unmounted.promise;
            await pending.current;
            await leaveHeldTable(current.current);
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

async function leaveHeldTable(held: HeldTable | undefined) {
    if (held?.onLeave === 'keep') {
        // The server tells only a player about a move who has no open session in the room.
        await rallar.disconnect();
        return;
    }
    if (held?.table.temporary) {
        await forgetRoomVisit('friend-table', held.table.room.roomRef.groupId);
    }
    if (held?.onLeave === 'close') {
        await leaveTable(held.table);
    }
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
    if (!visit) {
        return;
    }
    const { left, right } = await resumeTable(visit, signal);
    signal.throwIfAborted();
    if (right) {
        setTable(right);
    }
    else {
        gameNightNavigation.rememberFriendTable(undefined);
        if (visit.privateSeat) {
            await forgetRoomVisit('friend-table', visit.groupId);
        }
        setError(left ?? '');
    }
}
