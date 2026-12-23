import { useEffect, useState, type SubmitEvent } from 'react';

import { isRoomGuestDisplayName } from '@shared/api/room-guests/invitation.ts';
import { toError } from '@shared/resilience/to-error.ts';

import {
    enterGameNight,
    gameNightFailure,
    hostGameNight,
    openGameNight,
    stopGameNight,
    type GameNightEntry
} from './event.ts';
import { gameNightNavigation } from './game-night-navigation.ts';
import { OrganizerControls } from './organizer-controls.tsx';
import './lobby.css';

export function Lobby({ link }: { readonly link: string; }) {
    const [entry, setEntry] = useState<GameNightEntry>();
    const [lifetime] = useState(() => new AbortController());
    const { signal } = lifetime;
    useEffect(() => {
        async function open() {
            const next = await openGameNight(link, signal).catch((error): GameNightEntry => {
                const failure = gameNightFailure(toError(error));
                return gameNightNavigation.active ? failure : { kind: 'unavailable', message: failure.message };
            });
            if (!signal.aborted) {
                setEntry(next);
            }
        }
        void open();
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
            {entry?.kind !== 'active' && (
                <button
                    className="back"
                    onClick={() => gameNightNavigation.returnToLibrary(entry?.kind !== 'unavailable')}
                >
                    Back to library
                </button>
            )}
            {!entry && <p role="status">Opening Game Night…</p>}
            {(entry?.kind === 'unavailable' || entry?.kind === 'reconnect') && <p role="alert">{entry.message}</p>}
            {entry?.kind === 'reconnect' && <button onClick={() => location.reload()}>Retry</button>}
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
    const [busy, setBusy] = useState(false);
    async function submit(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy) {
            return;
        }
        const displayName = String(new FormData(event.currentTarget).get('name')).trim();
        if (!isRoomGuestDisplayName(displayName)) {
            setError('Enter a display name of up to 64 characters.');
            return;
        }
        setBusy(true);
        try {
            const active = entry.kind === 'host'
                ? await hostGameNight(displayName, signal)
                : await enterGameNight({ ...entry.invitation, displayName }, signal);
            if (!signal.aborted) {
                entered(active);
            }
        }
        catch (error) {
            if (signal.aborted) {
                return;
            }
            const failure = gameNightFailure(toError(error));
            if (failure.kind === 'reconnect' && !gameNightNavigation.active) {
                setError(failure.message);
                setBusy(false);
                return;
            }
            entered(failure);
        }
    }

    return (
        <form onSubmit={submit}>
            <h1>{entry.kind === 'host' ? 'Host Game Night' : 'Join Game Night'}</h1>
            <p>
                {entry.kind === 'host'
                    ? 'Invite up to five friends to a private Checkers lobby.'
                    : <>{entry.host} invited you to play Checkers.</>}
            </p>
            <label>
                Display name<input name="name" required maxLength={64} autoComplete="nickname" disabled={busy} />
            </label>
            {error && <p role="alert">{error}</p>}
            <button className="primary" disabled={busy}>{entry.kind === 'host' ? 'Create' : 'Join'}</button>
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
                        <OrganizerControls event={event} visit={visit} busy={busy} retryPending={retryPending} />
                    )}
                    <p>
                        Your place stays reserved while you’re away. Return from the library or reopen your invitation.
                    </p>
                </>
            )}
            {!view && (
                <p role="alert">
                    Game Night is closed or your access has ended. Check your connection and reopen your invitation.
                </p>
            )}
            {view && error && <p role="alert">Could not complete the action. Check your connection.</p>}
            <button onClick={() => gameNightNavigation.returnToLibrary(!!view && !view.closed)}>Back to library</button>
        </>
    );
}
