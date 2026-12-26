import { toError } from '@shared/resilience/to-error.ts';
import { useEffect, useState } from 'react';

import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import { findStateGroup } from '@shared-web/browser/state-read/state-snapshot-http-api.ts';

import type { GameNightVisit } from './event.ts';
import { accessEnded } from './game-night-failure.ts';
import { gameNightNavigation } from './game-night-navigation.ts';
import { forgetGameNightVisit } from './game-night-visits.ts';
import { movedGuest, movedMessage } from './transfer/moved-guest.ts';

interface UnavailableLobbyProps {
    readonly visit: GameNightVisit;
    readonly closed: boolean;
}

export function UnavailableLobby({ visit, closed }: UnavailableLobbyProps) {
    const [access, setAccess] = useState<'checking' | 'retry' | 'ended' | 'moved'>('checking');
    useEffect(() => {
        const lifetime = new AbortController();
        const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(3000)]);
        async function confirm() {
            const result = closed ? 'ended' : await checkLobbyAccess(visit, signal);
            if (result === 'ended' && !lifetime.signal.aborted) {
                await forgetGameNightVisit(visit.lobby.groupId);
            }
            if (!lifetime.signal.aborted) {
                setAccess(result);
            }
        }
        setAccess('checking');
        void confirm();
        return () => lifetime.abort();
    }, [visit, closed]);
    return (
        <>
            <h1>Game Night lobby</h1>
            {access === 'checking' && <p role="status">Checking your place…</p>}
            {access === 'moved' && <p role="status">{movedMessage}</p>}
            {access === 'ended' && (closed
                ? <p role="status">Game Night is closed.</p>
                : <p role="alert">Game Night is closed or your access has ended.</p>)}
            {access === 'retry' && (
                <>
                    <p role="alert">Could not load Game Night. Check your connection and try again.</p>
                    <button onClick={() => location.reload()}>Retry</button>
                </>
            )}
            <button
                disabled={access === 'checking'}
                onClick={() => gameNightNavigation.returnToLibrary(access === 'retry')}
            >
                Back to library
            </button>
        </>
    );
}

// A missing private view can mean offline, removal or a released court. Check the original lobby grant.
async function checkLobbyAccess(visit: GameNightVisit, signal: AbortSignal): Promise<'retry' | 'ended' | 'moved'> {
    const { lobby, displayName } = visit;
    try {
        const access = await new GuestEventTransfer(lobby).savedAccess();
        if (access) {
            const authSession = { ...access, username: displayName, guestRoom: lobby };
            const { group, members } = await findStateGroup(lobby.groupId, lobby, { authSession, signal });
            if (
                group.status === 'active' &&
                members.some((m) => m.principalId === access.clientId && m.status === 'active')
            ) {
                return 'retry';
            }
        }
    }
    catch (error) {
        if (!accessEnded(toError(error))) {
            return 'retry';
        }
    }
    try {
        return await movedGuest(lobby, signal) ? 'moved' : 'ended';
    }
    catch {
        return 'retry';
    }
}
