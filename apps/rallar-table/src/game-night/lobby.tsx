import { useEffect, useState, type SubmitEvent } from 'react';

import { isRoomGuestDisplayName } from '@shared/api/room-guests/invitation.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { ActiveLobby } from './active-lobby.tsx';
import {
    enterGameNight,
    gameNightFailure,
    hostGameNight,
    openGameNight,
    stopGameNight,
    type GameNightEntry
} from './event.ts';
import { gameNightNavigation } from './game-night-navigation.ts';
import { isNightGame, nightGames, nightTitle } from './round.ts';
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
            {entry?.kind === 'pending' && <RetryCreation entry={entry} signal={signal} entered={setEntry} />}
            {(entry?.kind === 'host' || entry?.kind === 'join') && (
                <Welcome entry={entry} signal={signal} entered={setEntry} />
            )}
            {entry?.kind === 'active' && <ActiveLobby {...entry} />}
        </main>
    );
}

interface WelcomeProps<Kind extends GameNightEntry['kind']> {
    readonly entry: Extract<GameNightEntry, { kind: Kind; }>;
    readonly signal: AbortSignal;
    entered(value: GameNightEntry): void;
}

function RetryCreation({ entry, signal, entered }: WelcomeProps<'pending'>) {
    const [busy, setBusy] = useState(false);
    async function retry() {
        setBusy(true);
        const next = await hostGameNight(entry.choices, signal, entry.requestId).catch((error) =>
            gameNightFailure(toError(error))
        );
        if (!signal.aborted) {
            setBusy(false);
            entered(next);
        }
    }
    return (
        <>
            <h1>Host Game Night</h1>
            <p role="alert">
                A {nightGames[entry.choices.game]} Game Night is pending for <bdi>{entry.choices.displayName}</bdi> with
                {' '}
                {entry.choices.twoTables ? 'two tables' : 'one table'}. Retry to recover it with these settings.
            </p>
            <button className="primary" disabled={busy} onClick={retry}>{busy ? 'Retrying…' : 'Retry'}</button>
        </>
    );
}

function Welcome({ entry, signal, entered }: WelcomeProps<'host' | 'join'>) {
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    async function submit(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy) {
            return;
        }
        const form = new FormData(event.currentTarget);
        const displayName = String(form.get('name')).trim();
        if (!isRoomGuestDisplayName(displayName)) {
            setError('Enter a display name of up to 64 characters.');
            return;
        }
        const game = entry.kind === 'host' ? form.get('game') : entry.game;
        if (!isNightGame(game)) {
            setError('Choose an available game.');
            return;
        }
        if (entry.kind === 'host' && !isRoomGuestDisplayName(nightTitle(game, displayName))) {
            setError('Please shorten your display name to fit the game title.');
            return;
        }
        setBusy(true);
        const admission = entry.kind === 'host'
            ? hostGameNight({ game, displayName, twoTables: form.has('twoTables') }, signal)
            : enterGameNight({ ...entry.invitation, displayName }, signal);
        const next = await admission.catch((error) => gameNightFailure(toError(error)));
        if (signal.aborted) {
            return;
        }
        setBusy(false);
        if (next.kind === 'reconnect' && !gameNightNavigation.active) {
            setError(next.message);
            return;
        }
        if (next.kind === 'join') {
            setError('Could not join. Check your display name and try again.');
        }
        entered(next);
    }

    return (
        <form onSubmit={submit}>
            <h1>{entry.kind === 'host' ? 'Host Game Night' : 'Join Game Night'}</h1>
            <p>
                {entry.kind === 'host'
                    ? 'Invite up to five friends to a private lobby.'
                    : (
                        <>
                            Join the {nightGames[entry.game]} evening started by <bdi>{entry.host}</bdi>.
                        </>
                    )}
            </p>
            {entry.kind === 'host' && (
                <label>
                    Game<select name="game" disabled={busy}>
                        {Object.entries(nightGames).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                    </select>
                </label>
            )}
            <label>
                Display name<input name="name" required maxLength={64} autoComplete="nickname" disabled={busy} />
            </label>
            {entry.kind === 'host' && (
                <label className="night-size">
                    <input type="checkbox" name="twoTables" disabled={busy} />
                    Two tables · up to four playing at once
                </label>
            )}
            {error && <p role="alert">{error}</p>}
            <button className="primary" disabled={busy}>{entry.kind === 'host' ? 'Create' : 'Join'}</button>
        </form>
    );
}
