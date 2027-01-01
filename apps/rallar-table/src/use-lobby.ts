import { useState } from 'react';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { needsInvitationCode } from '@shared-web/browser/auth/to-sign-in-failure.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { TemporaryGameEntry } from '@shared-web/game/temporary-game-seat.ts';
import type { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { gameNightNavigation, type FriendVisit } from './game-night/game-night-navigation.ts';
import { createKeptGame } from './kept-table/create-kept-game.ts';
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

/** Runs an action of the page and shows the message when it fails. */
type LobbyRun = (action: (signal: AbortSignal) => Promise<void>, message: string) => void;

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

    const entry = createTableEntry({
        run,
        becameGuest,
        open({ left, right }, signal) {
            current.current = right && toHeldTable(right);
            if (!signal.aborted) {
                setError(left ?? '');
                setTable(right);
            }
        }
    });
    const account = useAccountEntry({ run, setUser, setError });
    const kept = createKeptGame(current);
    return { user, busy, error, table, kept, ...entry, ...account, clearError: () => setError('') };
}

interface TableEntryPort extends Pick<LobbyLifecycle, 'becameGuest'> {
    run: LobbyRun;
    open(result: Either<string, TableRoom>, signal: AbortSignal): void;
}

interface TableEntry {
    enter(request: FormData | TableRoom['game'] | OpenTable, count?: number): void;
    resume(visit: FriendVisit): void;
    enterPrivate(entry: TemporaryGameEntry): void;
}

function createTableEntry({ run, becameGuest, open }: TableEntryPort): TableEntry {
    function enter(request: FormData | TableRoom['game'] | OpenTable, count?: number) {
        run(
            async (signal) => {
                const result = typeof request === 'function' ? await request(signal) : request instanceof FormData
                    ? await joinTable(request, signal)
                    : await createTable(request, signal, count);
                open(result, signal);
            },
            entryFailure(request)
        );
    }

    function resume(visit: FriendVisit) {
        run(async (signal) => open(await resumeTable(visit, signal), signal), 'Cannot reach Rallar. Try again.');
    }

    function enterPrivate(entry: TemporaryGameEntry) {
        becameGuest();
        run(async (signal) => {
            const result = await openPrivateTable(entry, signal);
            open(result, signal);
            if (!signal.aborted && result.right) {
                gameNightNavigation.rememberFriendTable({
                    groupId: result.right.room.roomRef.groupId,
                    series: '',
                    privateSeat: 'waiting'
                });
            }
        }, 'Cannot open this private table. Check your connection or invitation and try again.');
    }
    return { enter, resume, enterPrivate };
}

interface AccountEntryPort {
    run: LobbyRun;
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
