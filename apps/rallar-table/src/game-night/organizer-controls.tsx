import { useEffect, useState } from 'react';

import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';

import { toGameNightLink } from '../read-invitation.ts';
import { GameNightShare } from '../table-invitation.tsx';
import { followMembers, type GameNightVisit } from './event.ts';

interface OrganizerControlsProps {
    readonly event: RallarRoomEvent;
    readonly visit: GameNightVisit;
    readonly busy: boolean;
    readonly retryPending: boolean;
    readonly visible: boolean;
}

export function OrganizerControls({ event, visit, busy, retryPending, visible }: OrganizerControlsProps) {
    // A failed refresh hides host controls without clearing the event's pending operation.
    const [pending, setPending] = useState('');
    if (!visible) {
        return null;
    }
    function remove(principalId: string, displayName: string) {
        setPending('removing ' + displayName);
        void event.act({ action: 'remove', targetId: principalId });
    }

    function close() {
        setPending('closing Game Night');
        void event.act({ action: 'close' });
    }

    return (
        <>
            <fieldset disabled={busy || retryPending}>
                <Participants event={event} visit={visit} remove={remove} />
                <GameNightShare link={toGameNightLink(visit)} />
                <CloseGameNight close={close} />
            </fieldset>
            {busy && <p role="status">Pending: {pending}</p>}
            {retryPending && <button disabled={busy} onClick={() => event.retry()}>Retry {pending}</button>}
        </>
    );
}

function CloseGameNight({ close }: { close(): void; }) {
    const [confirm, setConfirm] = useState(false);
    return (
        <>
            {confirm
                ? (
                    <>
                        <p>Close the lobby for everyone?</p>
                        <button onClick={close}>
                            Confirm close
                        </button>
                        <button onClick={() => setConfirm(false)}>Cancel</button>
                    </>
                )
                : <button onClick={() => setConfirm(true)}>Close Game Night</button>}
        </>
    );
}

interface RemoveParticipantProps {
    remove(principalId: string, displayName: string): void;
    readonly principalId: string;
    readonly displayName: string;
}

function RemoveParticipant({ remove, principalId, displayName }: RemoveParticipantProps) {
    const [confirm, setConfirm] = useState(false);
    if (!confirm) {
        return <button aria-label={'Remove ' + displayName} onClick={() => setConfirm(true)}>Remove</button>;
    }
    return (
        <div>
            <p>End {displayName}’s access and free their place?</p>
            <button onClick={() => remove(principalId, displayName)}>Confirm remove</button>
            <button onClick={() => setConfirm(false)}>Cancel</button>
        </div>
    );
}

interface ParticipantsProps {
    readonly event: RallarRoomEvent;
    readonly visit: GameNightVisit;
    readonly remove: RemoveParticipantProps['remove'];
}

function Participants({ event, visit, remove }: ParticipantsProps) {
    const [roster] = useState(() => event.organizerView());
    const [state, setState] = useState(roster.getState());
    useEffect(() => {
        const unsubscribe = roster.onChange(setState);
        const stop = followMembers(visit, () => roster.refresh());
        void roster.start();
        return () => {
            stop();
            unsubscribe();
            roster.stop();
        };
    }, [roster, visit]);
    return (
        <>
            <h2>Participants</h2>
            {state.error && <p role="alert">Cannot load participants.</p>}
            <ul aria-label="Participants" aria-live="polite">
                {state.view?.players.map((player) => (
                    <li key={player.principalId}>
                        {player.principalId === state.view?.organizerId
                            ? <bdi>{visit.displayName} · Host</bdi>
                            : (
                                <>
                                    <bdi>{player.displayName}</bdi>
                                    <RemoveParticipant remove={remove} {...player} />
                                </>
                            )}
                    </li>
                ))}
            </ul>
            <button className="link" onClick={() => roster.refresh()}>Refresh participants</button>
        </>
    );
}
