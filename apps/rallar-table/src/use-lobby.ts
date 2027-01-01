import { useState } from 'react';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { needsInvitationCode } from '@shared-web/browser/auth/to-sign-in-failure.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { TemporaryGameEntry } from '@shared-web/game/temporary-game-seat.ts';
import type { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { gameNightNavigation, type FriendVisit } from './game-night/game-night-navigation.ts';
import { writeRoomVisit } from './game-night/game-night-visits.ts';
import { endKeptTable } from './kept-table/end-kept-table.ts';
import type { OpenTable } from './opponents/direct-invitation.ts';
import { openPrivateTable } from './private/open-private-table.ts';
import {
    authenticate,
    createTable,
    joinTable,
    logout,
    resumeTable,
    type TableRoom
} from './table-room.ts';
import { toHeldTable, useLobbySession } from './use-lobby-session.ts';

export interface LobbyLifecycle {
    /** The page now runs as a guest instead of the stored login. */
    becameGuest(): void;
    /** The lobby is gone, and its table and guest session have been left. */
    closed(): void;
}

export function useLobby({ becameGuest, closed }: LobbyLifecycle) {
    const [user, setUser] = useState<string>();
    const [busy, setBusy] = useState(true);
    const [error, setError] = useState('');
    const [table, setTable] = useState<TableRoom>();
    const { lifetime, pending, current } = useLobbySession({ closed, setUser, setBusy, setError, setTable });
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

    function enter(request: FormData | TableRoom['game'] | OpenTable, count?: number) {
        run(
            async (signal) => {
                const result = typeof request === 'function' ? await request(signal) : request instanceof FormData
                    ? await joinTable(request, signal)
                    : await createTable(request, signal, count);
                openTable(result, signal);
            },
            entryFailure(request)
        );
    }

    function openTable({ left, right }: Either<string, TableRoom>, signal: AbortSignal) {
        current.current = right && toHeldTable(right);
        if (!signal.aborted) {
            setError(left ?? '');
            setTable(right);
        }
    }

    function resume(visit: FriendVisit) {
        run(async (signal) => openTable(await resumeTable(visit, signal), signal), 'Cannot reach Rallar. Try again.');
    }

    function enterPrivate(entry: TemporaryGameEntry) {
        becameGuest();
        run(async (signal) => {
            const result = await openPrivateTable(entry, signal);
            openTable(result, signal);
            if (!signal.aborted && result.right) {
                gameNightNavigation.rememberFriendTable({
                    groupId: result.right.room.roomRef.groupId,
                    series: '',
                    privateSeat: 'waiting'
                });
            }
        }, 'Cannot open this private table. Check your connection or invitation and try again.');
    }
    const account = useAccountEntry({ run, setUser, setError });
    const kept = { started: () => keepGame(current), end: () => endGame(current), close: () => closeEnded(current) };
    return { user, busy, error, table, enter, enterPrivate, resume, kept, ...account, clearError: () => setError('') };
}

type Held = ReturnType<typeof useLobbySession>['current'];

/** From here on the player can leave the page and continue later. */
function keepGame(current: Held) {
    const table = current.current?.table;
    if (!table) {
        return;
    }
    current.current = { table, onLeave: 'keep' };
    const { groupId } = table.room.roomRef;
    if (table.temporary) {
        gameNightNavigation.rememberFriendTable({ groupId, series: '', privateSeat: 'playing' });
        void writeRoomVisit('friend-table', groupId, Date.now());
    }
    else {
        gameNightNavigation.rememberFriendTable({ groupId, series: '', principalId: rallar.session()?.clientId });
    }
}

async function endGame(current: Held) {
    const table = current.current?.table;
    if (!table) {
        return;
    }
    // The room tells this page of its own departure as it does of the friend's.
    current.current = { table, onLeave: 'ended' };
    try {
        await endKeptTable(table);
    }
    catch (error) {
        current.current = { table, onLeave: 'keep' };
        throw error;
    }
}

/** False when this page ends the table itself. Otherwise leaving the page also closes what the friend left behind. */
function closeEnded(current: Held): boolean {
    if (!current.current || current.current.onLeave === 'ended') {
        return false;
    }
    current.current = { ...current.current, onLeave: 'close' };
    return true;
}

interface AccountEntryPort {
    run(action: (signal: AbortSignal) => Promise<void>, message: string): void;
    setUser(user: string | undefined): void;
    setError(error: string): void;
}

function useAccountEntry({ run, setUser, setError }: AccountEntryPort) {
    const [asksInvitationCode, setAsksInvitationCode] = useState(false);

    function login(form: FormData, register: boolean) {
        run(async (signal) => {
            const { left, right } = await authenticate(form, register, signal);
            if (!signal.aborted) {
                setError(left?.message ?? '');
                setAsksInvitationCode((asked) => asked || (left !== undefined && needsInvitationCode(left)));
                setUser(right);
            }
        }, 'Signed in, but the connection failed. Try again.');
    }

    function signOut() {
        run(async (signal) => {
            await logout(signal);
            if (!signal.aborted) {
                setUser(undefined);
            }
        }, 'Sign out failed.');
    }
    return { asksInvitationCode, login, signOut };
}

function accessFailure(error: Error, fallback: string) {
    if (error instanceof ApiHttpError) {
        if (error.policyError?.code === 'group-full') {
            return 'This table is full.';
        }
        if (error.status === 404 || error.status === 410) {
            return 'This table has closed or expired.';
        }
    }
    return fallback;
}

function entryFailure(request: FormData | TableRoom['game'] | OpenTable) {
    return typeof request === 'function'
        ? 'Invitation cancelled or unavailable. You can share a QR table instead.'
        : request instanceof FormData
        ? 'Check the table link and code. The code may have expired or the table may be full.'
        : 'Could not create the table. Try again.';
}
