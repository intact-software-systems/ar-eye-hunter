import { useContext, useEffect, useState } from 'react';

import { StillTryingStatus } from '@shared-react/disconnection/still-trying-status.tsx';
import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { isAccessEnded } from '@shared-web/browser/api/read-api-view.ts';
import type { GuestLobbyConnection } from '@shared-web/browser/rooms/connection/guest-lobby-connection.ts';
import { previewRoomGuestInvitation } from '@shared-web/browser/rooms/entry/temporary-room-creation.ts';
import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import { findStateGroup } from '@shared-web/browser/state-read/state-snapshot-http-api.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { GameNightInvitation } from '../read-invitation.ts';
import { NextGameNight } from '../tournament/reuse-roster.tsx';
import type { GameNightVisit } from './event.ts';
import { gameNightNavigation } from './game-night-navigation.ts';
import { forgetRoomVisit } from './game-night-visits.ts';
import { movedGuest, movedMessage } from './transfer/moved-guest.ts';

interface UnavailableLobbyProps {
    readonly visit: GameNightVisit;
    readonly event: RallarRoomEvent;
    readonly link: GuestLobbyConnection.State;
    readonly closed: boolean;
    readonly requestedClose: boolean;
}

export function UnavailableLobby({ visit, event, link, closed, requestedClose }: UnavailableLobbyProps) {
    const draft = useContext(NextGameNight);
    const canRestart = draft && !draft.reviewing && draft.names.length > 0;
    const checkInvitation = !closed && requestedClose && visit.invitationSecret !== null ? visit : undefined;
    const [access, setAccess] = useState<'checking' | 'retry' | 'ended' | 'moved'>('checking');
    const readFailure = event.getReadFailure();
    const refused = readFailure !== undefined && isAccessEnded(readFailure);
    useEffect(() => {
        const lifetime = new AbortController();
        const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(3000)]);
        async function confirm() {
            const result = closed ? 'ended' : await checkLobbyAccess(visit, signal);
            if (result === 'ended' && !lifetime.signal.aborted) {
                await forgetRoomVisit('game-night', visit.lobby.groupId);
            }
            if (!lifetime.signal.aborted) {
                setAccess(result);
            }
        }
        setAccess('checking');
        void confirm();
        return () => lifetime.abort();
    }, [visit, closed, refused]);
    return (
        <>
            <h1>Game Night lobby</h1>
            {access === 'checking' && <p role="status">Checking your place…</p>}
            {access === 'moved' && <p role="status">{movedMessage}</p>}
            {access === 'ended' && (closed
                ? <p role="status">Game Night is closed.</p>
                : <p role="alert">Game Night is closed or your access has ended.</p>)}
            {access === 'retry' && link.connection.kind === 'steady' && (link.isReturning
                ? <StillTryingStatus />
                : (
                    <>
                        <p role="alert">Could not load Game Night. This page asks again by itself.</p>
                        <button onClick={() => event.refresh()}>Retry</button>
                    </>
                ))}
            {access === 'ended' && canRestart && (closed || checkInvitation) && (
                <HostAgain invitation={checkInvitation} host={draft.host} />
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

interface HostAgainProps {
    readonly invitation?: GameNightInvitation;
    host(): void;
}

function HostAgain({ invitation, host }: HostAgainProps) {
    const [status, show] = useState<'checking' | 'retry' | 'closed'>('checking');
    useEffect(() => {
        if (!invitation || status !== 'checking') {
            return;
        }
        const lifetime = new AbortController();
        const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(3000)]);
        void invitationEnded(invitation, signal).then((ended) => {
            if (!lifetime.signal.aborted) {
                show(ended ? 'closed' : 'retry');
            }
        });
        return () => lifetime.abort();
    }, [invitation, status]);
    if (!invitation || status === 'closed') {
        return <button onClick={host}>Host next Game Night</button>;
    }
    if (status === 'checking') {
        return <p role="status">Checking the old invitation…</p>;
    }
    return (
        <>
            <p role="alert">Could not confirm the previous invitation has ended.</p>
            <button onClick={() => show('checking')}>Check closure again</button>
        </>
    );
}

// Closing revokes the host's room access before a final private event view can arrive.
async function invitationEnded(visit: GameNightInvitation, signal: AbortSignal) {
    try {
        await previewRoomGuestInvitation(visit.lobby, visit.invitationSecret, signal);
        return false;
    }
    catch (error) {
        return error instanceof ApiHttpError && error.status === 404;
    }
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
        if (!isAccessEnded(toError(error))) {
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
