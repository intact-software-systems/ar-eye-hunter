import { useState } from 'react';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { needsInvitationCode } from '@shared-web/browser/auth/to-sign-in-failure.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { TemporaryGameEntry } from '@shared-web/game/temporary-game-seat.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { gameNightNavigation } from './game-night/game-night-navigation.ts';
import type { OpenTable } from './opponents/direct-invitation.ts';
import { openPrivateTable } from './private/open-private-table.ts';
import {
    authenticate,
    createTable,
    joinTable,
    logout,
    type TableRoom
} from './table-room.ts';
import { useLobbySession } from './use-lobby-session.ts';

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
                current.current = result.right;
                if (!signal.aborted) {
                    setError(result.left ?? '');
                    setTable(result.right);
                }
            },
            entryFailure(request)
        );
    }

    function enterPrivate(entry: TemporaryGameEntry) {
        becameGuest();
        run(async (signal) => {
            const { left, right: result } = await openPrivateTable(entry, signal);
            current.current = result;
            if (!signal.aborted) {
                setError(left ?? '');
                rememberWaitingSeat(result);
                setTable(result);
            }
        }, 'Cannot open this private table. Check your connection or invitation and try again.');
    }
    const account = useAccountEntry({ run, setUser, setError });
    return { user, busy, error, table, enter, enterPrivate, ...account, clearError: () => setError('') };
}

function rememberWaitingSeat(table: TableRoom | undefined) {
    const principalId = rallar.session()?.clientId;
    if (table && principalId) {
        gameNightNavigation.rememberFriendTable({
            groupId: table.room.roomRef.groupId,
            principalId,
            series: '',
            privateSeat: 'waiting'
        });
    }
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
