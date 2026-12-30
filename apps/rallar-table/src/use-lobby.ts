import { rallar } from '@shared-web/browser/rallar.ts';
import type { TemporaryGameEntry } from '@shared-web/game/temporary-game-seat.ts';
import {
    useState
} from 'react';
import { gameNightNavigation } from './game-night/game-night-navigation.ts';
import type { OpenTable } from './opponents/direct-invitation.ts';
import { useLobbySession } from './use-lobby-session.ts';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { toError } from '@shared/resilience/to-error.ts';

import {
    authenticate,
    createTable,
    joinTable,
    logout,
    openPrivateTable,
    type TableRoom
} from './table-room.ts';

export function useLobby() {
    const [user, setUser] = useState<string>();
    const [busy, setBusy] = useState(true);
    const [error, setError] = useState('');
    const [table, setTable] = useState<TableRoom>();
    const { lifetime, pending, current } = useLobbySession({ setUser, setBusy, setError, setTable });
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
            typeof request === 'function'
                ? 'Invitation cancelled or unavailable. You can share a QR table instead.'
                : request instanceof FormData
                ? 'Check the table link and code. The code may have expired or the table may be full.'
                : 'Could not create the table. Try again.'
        );
    }

    function enterPrivate(entry: TemporaryGameEntry) {
        run(async (signal) => {
            const result = await openPrivateTable(entry, signal);
            current.current = result;
            const principalId = rallar.session()?.clientId;
            if (!signal.aborted && principalId) {
                gameNightNavigation.rememberFriendTable({
                    groupId: result.room.roomRef.groupId,
                    principalId,
                    series: '',
                    privateSeat: 'waiting'
                });
                setTable(result);
            }
        }, 'Cannot open this private table. Check your connection or invitation and try again.');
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
    return { user, busy, error, table, enter, enterPrivate, login, signOut, clearError: () => setError('') };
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
