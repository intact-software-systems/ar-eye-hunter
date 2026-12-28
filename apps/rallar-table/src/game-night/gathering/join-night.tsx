import type { EventInvitations } from '@shared-web/browser/rooms/events/event-invitations.ts';
import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import type { EventInvitationView } from '@shared/api/room-events/event-invitation.ts';
import { isRoomGuestDisplayName } from '@shared/api/room-guests/invitation.ts';
import { useEffect, useState } from 'react';
import { readAdmission, saveApprovedVisit } from '../game-night-admission.ts';
import { gameNightNavigation } from '../game-night-navigation.ts';

interface JoinNightProps {
    readonly resource: EventInvitations;
    readonly view: EventInvitationView;
    openNight(): void;
}

async function enterNight({ resource, view, openNight }: JoinNightProps, displayName: string, signal: AbortSignal) {
    const { invitationId, lobby, admitted } = view;
    const guest = new GuestEventTransfer(lobby);
    if (!await guest.savedAccess()) {
        await resource.act({
            action: 'claim',
            lobby,
            invitationId,
            displayName: admitted ? null : displayName
        });
        if (resource.getState().error || signal.aborted) {
            return;
        }
    }
    const saved = await readAdmission(lobby);
    signal.throwIfAborted();
    if (!saved || saved.pendingRequestId) {
        await saveApprovedVisit(lobby, displayName || 'Guest', signal);
    }
    else {
        gameNightNavigation.activate(lobby.groupId);
    }
    signal.throwIfAborted();
    openNight();
}

export function JoinNight(props: JoinNightProps) {
    const [name, setName] = useState('');
    const [staying, stay] = useState(false);
    const [error, setError] = useState('');
    const [lifetime] = useState(() => new AbortController());
    useEffect(() => () => lifetime.abort(), [lifetime]);
    const { admitted } = props.view;
    async function enter() {
        const { signal } = lifetime;
        const displayName = name.trim();
        setError('');
        if (!admitted && !isRoomGuestDisplayName(displayName)) {
            setError('Enter a player name.');
            return;
        }
        try {
            await enterNight(props, displayName, signal);
        }
        catch {
            if (!signal.aborted) {
                setError('Could not open Game Night. Try again.');
            }
        }
    }
    return (
        <>
            {error && <p role="alert">{error}</p>}
            {!admitted && (
                <label>
                    Player name<input maxLength={64} value={name} onChange={(event) => setName(event.target.value)} />
                </label>
            )}
            <button className="primary" onClick={() => void enter()}>
                {admitted ? 'Resume Game Night' : 'Join Game Night'}
            </button>
            {!admitted && (staying
                ? <p>You can join later while the invitation is open.</p>
                : <button onClick={() => stay(true)}>Stay in party</button>)}
        </>
    );
}
