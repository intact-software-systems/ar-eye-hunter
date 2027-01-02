import { useState } from 'react';

import { needsInvitationCode } from '@shared-web/browser/auth/to-sign-in-failure.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { TemporaryGameEntry } from '@shared-web/game/temporary-game-seat.ts';
import { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { gameNightNavigation, type FriendVisit } from './game-night/game-night-navigation.ts';
import type { TableEnding } from './kept-table/end-table.tsx';
import type { HeldTable } from './kept-table/held-table.ts';
import { resumeTable } from './kept-table/resume-table.ts';
import { toTableRefusal } from './kept-table/table-refusal.ts';
import type { OpenTable } from './opponents/direct-invitation.ts';
import { openPrivateTable } from './private/open-private-table.ts';
import {
    authenticate,
    createTable,
    endLogin,
    joinTable,
    revokeLogin,
    type TableRoom
} from './table-room.ts';
import { useLobbySession } from './use-lobby-session.ts';

export interface LobbyLifecycle {
    readonly held: HeldTable;
    /** Back to the library. */
    leave(): void;
    /** The page now runs as a guest instead of the stored login. */
    becameGuest(): void;
    /** The lobby is gone, and its table and guest session have been left. */
    closed(): void;
}

/** Runs an action of the page and shows the message when it fails. */
type LobbyRun = (action: (signal: AbortSignal) => Promise<void>, message: string) => void;

export function useLobby({ held, leave, becameGuest, closed }: LobbyLifecycle) {
    const [user, setUser] = useState<string>();
    const [busy, setBusy] = useState(true);
    const [error, setError] = useState('');
    const [table, setTable] = useState<TableRoom>();
    // The library of this page reads the running tables again after each try to open one.
    const [attempt, setAttempt] = useState(0);
    const { lifetime, pending } = useLobbySession({ held, closed, setUser, setBusy, setError, open });
    function open({ left, right }: Either<string, TableRoom>) {
        const isShown = !lifetime.signal.aborted;
        held.hold(right, isShown);
        if (isShown) {
            setError(left ?? '');
            setTable(right);
            setAttempt((count) => count + 1);
        }
    }
    function run(action: (signal: AbortSignal) => Promise<void>, message: string) {
        const { signal } = lifetime;
        setError('');
        setBusy(true);
        pending.current = action(signal)
            .catch((cause) => {
                if (!signal.aborted) {
                    setError(toTableRefusal(toError(cause)) ?? message);
                }
            })
            .finally(() => {
                if (!signal.aborted) {
                    setBusy(false);
                }
            });
    }

    const entry = createTableEntry({ run, becameGuest, open });
    const account = useAccountEntry({ run, setUser, setError, open });
    function signedOut() {
        setUser(undefined);
        open(Either.ofLeft('Your sign-in has ended. Sign in to continue this game.'));
    }
    /** Rejects when it could not. A player who is leaving meanwhile goes on by the way they chose. */
    async function endTable(ending: TableEnding) {
        await held.end(ending);
        if (!lifetime.signal.aborted) {
            leave();
        }
    }
    return {
        user,
        busy,
        error,
        table,
        attempt,
        ...entry,
        ...account,
        signedOut,
        endTable,
        clearError: () => setError('')
    };
}

interface TableEntryPort extends Pick<LobbyLifecycle, 'becameGuest'> {
    run: LobbyRun;
    open(result: Either<string, TableRoom>): void;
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
                open(result);
            },
            entryFailure(request)
        );
    }

    function resume(visit: FriendVisit) {
        run(async (signal) => open(await resumeTable(visit, signal)), 'Cannot reach Rallar. Try again.');
    }

    function enterPrivate(entry: TemporaryGameEntry) {
        becameGuest();
        run(async (signal) => {
            open(await openPrivateTable(entry, signal));
        }, 'Cannot open this private table. Check your connection or invitation and try again.');
    }
    return { enter, resume, enterPrivate };
}

interface AccountEntryPort extends Pick<TableEntryPort, 'run' | 'open'> {
    setUser(user: string | undefined): void;
    setError(error: string): void;
}

function useAccountEntry({ run, setUser, setError, open }: AccountEntryPort) {
    const [asksInvitationCode, setAsksInvitationCode] = useState(false);
    const [isSigningOut, setSigningOut] = useState(false);

    function login(form: FormData, register: boolean) {
        run(async (signal) => {
            const { left, right } = await authenticate(form, register, signal);
            if (signal.aborted) {
                return;
            }
            setError(left?.message ?? '');
            setAsksInvitationCode((asked) => asked || (left !== undefined && needsInvitationCode(left)));
            setUser(right);
            const visit = gameNightNavigation.friendTable;
            if (right && visit && visit.principalId === rallar.session()?.clientId) {
                // The sign-in of this player ended at the table, and the page still knows the way back.
                open(await resumeTable(visit, signal));
            }
        }, 'Signed in, but the connection failed. Try again.');
    }

    function signOut() {
        setSigningOut(true);
        run(async (signal) => {
            try {
                const login = await endLogin();
                setUser(undefined);
                // The player goes on meanwhile: a silent server can take minutes.
                void (login && revokeLogin(login).catch(() => {
                    // Once somebody is signed in, this would read as a word about the new sign-in.
                    if (!signal.aborted && !rallar.session()) {
                        setError(
                            'This device forgot your sign-in, but the server did not confirm its end. ' +
                                'It can stay valid until it expires.'
                        );
                    }
                }));
            }
            finally {
                setSigningOut(false);
            }
        }, 'Sign out failed.');
    }
    return { asksInvitationCode, login, signOut, isSigningOut };
}

function entryFailure(request: FormData | TableRoom['game'] | OpenTable) {
    return typeof request === 'function'
        ? 'Invitation cancelled or unavailable. You can share a QR table instead.'
        : request instanceof FormData
        ? 'Check the table link and code. The code may have expired or the table may be full.'
        : 'Could not create the table. Try again.';
}
