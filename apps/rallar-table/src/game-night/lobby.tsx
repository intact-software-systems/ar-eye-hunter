import { useEffect, useState } from 'react';

import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import { isRoomGuestDisplayName } from '@shared/api/room-guests/invitation.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { toGameNightLink } from '../read-invitation.ts';
import { GameNightShare } from '../table-invitation.tsx';
import {
    backToLibrary,
    enterGameNight,
    followMembers,
    gameNightFailure,
    hostGameNight,
    openGameNight,
    pauseGameNight,
    stopGameNight,
    type GameNightEntry,
    type GameNightVisit
} from './event.ts';
import './lobby.css';

export function Lobby({ link }: { readonly link: string; }) {
    const [entry, setEntry] = useState<GameNightEntry>();
    const [lifetime] = useState(() => new AbortController());
    const { signal } = lifetime;
    useEffect(() => {
        void openGameNight(link, signal).then((value) => {
            if (!signal.aborted) {
                setEntry(value);
            }
        }, (error) => {
            if (!signal.aborted) {
                setEntry({ kind: 'unavailable', message: gameNightFailure(toError(error)) });
            }
        });
        function dispose() {
            lifetime.abort();
            stopGameNight();
        }
        window.addEventListener('pagehide', (event) => {
            if (!event.persisted) {
                dispose();
            }
        }, { signal });
        return dispose;
    }, [link, lifetime, signal]);

    return (
        <main className="page lobby night">
            {entry?.kind !== 'active' && <button className="back" onClick={backToLibrary}>Back to library</button>}
            {!entry && <p role="status">Opening Game Night…</p>}
            {entry?.kind === 'unavailable' && <p role="alert">{entry.message}</p>}
            {(entry?.kind === 'host' || entry?.kind === 'join') && (
                <Welcome entry={entry} signal={signal} entered={setEntry} />
            )}
            {entry?.kind === 'active' && <ActiveLobby {...entry} />}
        </main>
    );
}

interface WelcomeProps {
    readonly entry: Extract<GameNightEntry, { kind: 'host' | 'join'; }>;
    readonly signal: AbortSignal;
    entered(value: GameNightEntry): void;
}

function Welcome({ entry, signal, entered }: WelcomeProps) {
    const [error, setError] = useState('');
    async function submit(form: FormData) {
        const displayName = String(form.get('name')).trim();
        if (!isRoomGuestDisplayName(displayName)) {
            setError('Enter a display name of up to 64 characters.');
            return;
        }
        try {
            const active = entry.kind === 'host'
                ? await hostGameNight(displayName, signal)
                : await enterGameNight({ ...entry.invitation, displayName }, signal);
            if (!signal.aborted) {
                entered(active);
            }
        }
        catch (error) {
            if (!signal.aborted) {
                setError(gameNightFailure(toError(error)));
            }
        }
    }

    return (
        <form action={submit}>
            <h1>{entry.kind === 'host' ? 'Host Game Night' : 'Join Game Night'}</h1>
            <p>
                {entry.kind === 'host'
                    ? 'Invite up to five friends to a private Checkers lobby.'
                    : <>{entry.host} invited you to play Checkers.</>}
            </p>
            <label>
                Display name<input name="name" required maxLength={64} autoComplete="nickname" />
            </label>
            {error && <p role="alert">{error}</p>}
            <button className="primary">{entry.kind === 'host' ? 'Create' : 'Join'}</button>
        </form>
    );
}

function ActiveLobby({ event, visit }: Extract<GameNightEntry, { kind: 'active'; }>) {
    const [state, setState] = useState(event.getState());
    useEffect(() => event.onChange(setState), [event]);
    const { view, error, busy, retryPending } = state;

    return (
        <>
            <h1>Game Night lobby</h1>
            {view?.closed ? <p role="status">Game Night is closed.</p> : view && (
                <>
                    <p>
                        Welcome, <bdi>{visit.displayName}</bdi>.{' '}
                        {view.isOrganizer ? 'You are hosting.' : 'You joined as a guest.'}
                    </p>
                    {view.courts.map((court, index) => (
                        <div key={court.groupId} className="night-table">
                            <span>Table {index + 1} · Checkers</span>
                            <span>{court.capacity - court.availableSeats} of {court.capacity} seats taken</span>
                        </div>
                    ))}
                    {view.isOrganizer && (
                        <>
                            <Participants event={event} visit={visit} />
                            <GameNightShare link={toGameNightLink(visit)} />
                            <CloseGameNight event={event} disabled={busy || retryPending} />
                        </>
                    )}
                </>
            )}
            {!view && (
                <p role="alert">
                    Game Night is closed or your access has ended. Check your connection and reopen your invitation.
                </p>
            )}
            {view && error && <p role="alert">Could not complete the action. Check your connection.</p>}
            {retryPending && <button disabled={busy} onClick={() => event.retry()}>Retry</button>}
            {view && !view.closed && (
                <p>Your place stays reserved while you’re away. Return from the library or reopen your invitation.</p>
            )}
            <button onClick={view && !view.closed ? pauseGameNight : backToLibrary}>Back to library</button>
        </>
    );
}

function CloseGameNight({ event, disabled }: { readonly event: RallarRoomEvent; readonly disabled: boolean; }) {
    const [confirm, setConfirm] = useState(false);
    return (
        <>
            {confirm
                ? (
                    <>
                        <p>Close the lobby for everyone?</p>
                        <button
                            disabled={disabled}
                            onClick={() => event.act({ action: 'close' })}
                        >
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
    readonly event: RallarRoomEvent;
    readonly principalId: string;
    readonly displayName: string;
}

function RemoveParticipant({ event, principalId, displayName }: RemoveParticipantProps) {
    const [confirm, setConfirm] = useState(false);
    if (!confirm) {
        return <button aria-label={'Remove ' + displayName} onClick={() => setConfirm(true)}>Remove</button>;
    }
    return (
        <div>
            <p>End {displayName}’s access and free their place?</p>
            <button onClick={() => event.act({ action: 'remove', targetId: principalId })}>Confirm remove</button>
            <button onClick={() => setConfirm(false)}>Cancel</button>
        </div>
    );
}

function Participants({ event, visit }: { readonly event: RallarRoomEvent; readonly visit: GameNightVisit; }) {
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
                                    <RemoveParticipant event={event} {...player} />
                                </>
                            )}
                    </li>
                ))}
            </ul>
            <button className="link" onClick={() => roster.refresh()}>Refresh participants</button>
        </>
    );
}
