import { useEffect, useState } from 'react';

import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';

import { toGameNightLink } from '../read-invitation.ts';
import { GameNightShare } from '../table-invitation.tsx';
import { followMembers, type GameNightVisit } from './event.ts';
import type { EventActions } from './seating.tsx';

interface OrganizerControlsProps extends EventActions {
    readonly event: RallarRoomEvent;
    readonly visit: GameNightVisit;
    readonly visible: boolean;
}

export function OrganizerControls({ event, visit, act, disabled, visible }: OrganizerControlsProps) {
    if (!visible) {
        return null;
    }
    function remove(principalId: string, displayName: string) {
        act('removing ' + displayName, { action: 'remove', targetId: principalId });
    }

    function close() {
        act('closing Game Night', { action: 'close' });
    }

    return (
        <fieldset disabled={disabled}>
            <Participants event={event} visit={visit} remove={remove} />
            <GameNightShare link={toGameNightLink(visit)} />
            <CloseGameNight close={close} />
        </fieldset>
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

function useRoster(event: RallarRoomEvent, visit: GameNightVisit) {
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

    const revision = event.getState().view?.revision;
    const stale = revision !== undefined && state.view !== null && state.view.revision < revision;
    useEffect(() => {
        if (stale) {
            void roster.refresh();
        }
    }, [roster, stale, revision]);

    return { roster, state, stale };
}

function Participants({ event, visit, remove }: ParticipantsProps) {
    const { roster, state, stale } = useRoster(event, visit);
    const view = stale || state.error ? null : state.view;
    const seats = view?.courts.flatMap((court) => court.seats);
    return (
        <>
            <h2>Participants</h2>
            {state.error && <p role="alert">Cannot load participants.</p>}
            <ul aria-label="Participants" aria-live="polite">
                {view?.players.map((player) => (
                    <li key={player.principalId}>
                        {player.principalId === view.organizerId
                            ? <bdi>{visit.displayName} · Host</bdi>
                            : (
                                <>
                                    <bdi>{player.displayName}</bdi>
                                    {seats?.some((seat) =>
                                            seat.principalId === player.principalId && seat.deadline === null
                                        )
                                        ? <span>Release the table before removing this player.</span>
                                        : <RemoveParticipant remove={remove} {...player} />}
                                </>
                            )}
                    </li>
                ))}
            </ul>
            <button className="link" onClick={() => roster.refresh()}>Refresh participants</button>
        </>
    );
}
