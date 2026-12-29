import { useEffect, useState, type FormEvent } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import { RallarTournamentCatalog } from '@shared-web/browser/tournaments/rallar-tournament-catalog.ts';
import { toTournamentLink } from '@shared-web/browser/tournaments/tournament-link.ts';
import type { TournamentCatalogEntry } from '@shared/api/tournaments/tournament-catalog.ts';

import { toRelicRoomGroupRef } from '../../../packages/relic-hunters/src/protocol.ts';

declare const __RELIC_SOURCE__: 'local' | 'hosted';
const localGame = 'http://127.0.0.1:5175';
const { applicationId, workspaceId } = toRelicRoomGroupRef('scope');
const scope = { applicationId, workspaceId };
const start = { connect: true, refreshRooms: false, refreshPeople: false };
const clock = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

interface TournamentsProps {
    readonly destination: string;
}

export default function Tournaments(props: TournamentsProps) {
    const destination = __RELIC_SOURCE__ === 'local' ? localGame : props.destination;
    const [owner] = useState(() =>
        RallarTournamentCatalog.createBrowser(rallar, { scope, limit: 12, timeoutMs: 10000 })
    );
    const [state, setState] = useState(owner.getState());
    const [pending, setPending] = useState(true);
    const [error, setError] = useState('');
    useEffect(() => {
        const controller = new AbortController();
        const unsubscribe = owner.onChange(setState);
        async function open() {
            await owner.changeView('showcase');
            await rallar.setup({
                ...scope,
                apiBaseUrl: __RELIC_SOURCE__ === 'local'
                    ? localGame
                    : 'https://relic.rallar.intactss.com',
                start: { ...start, signal: controller.signal }
            });
            controller.signal.throwIfAborted();
            await owner.start();
        }
        void open().catch(() => setError('The tournament service is unavailable.')).finally(() => setPending(false));
        return () => {
            controller.abort();
            unsubscribe();
            owner.stop();
        };
    }, [owner]);

    async function authenticate(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        setPending(true);
        setError('');
        try {
            await rallar.auth.login({
                username: String(form.get('username')).trim(),
                password: String(form.get('password'))
            });
            await rallar.start(start);
            await owner.start();
        }
        catch {
            setError('Could not open the catalogue. Check your account and connection.');
        }
        finally {
            setPending(false);
        }
    }

    async function refresh() {
        setPending(true);
        setError('');
        try {
            await owner.refresh();
        }
        catch {
            setError('Could not refresh the catalogue.');
        }
        finally {
            setPending(false);
        }
    }

    async function signOut() {
        setPending(true);
        setError('');
        try {
            await rallar.auth.logout();
        }
        catch {
            setError('Could not sign out. Try again.');
        }
        finally {
            setPending(false);
        }
    }

    const ready = !pending && !error && !state.paused && !state.stale && state.status === 'ready' &&
        state.view === 'showcase';
    return (
        <>
            {error && <p role="alert">{error}</p>}
            {(pending || state.status === 'loading') && <p role="status">Opening tournaments…</p>}
            {state.status === 'signed-out' && !pending && (
                <form onSubmit={authenticate}>
                    <label>
                        Username<input name="username" autoComplete="username" required />
                    </label>
                    <label>
                        Password<input type="password" name="password" autoComplete="current-password" required />
                    </label>
                    <button type="submit">Sign in to Relic Hunters</button>
                </form>
            )}
            {state.status !== 'signed-out' && (
                <div className="account">
                    <button type="button" disabled={pending} onClick={() => void signOut()}>Sign out</button>
                    <button type="button" disabled={pending || state.paused} onClick={() => void refresh()}>
                        Refresh tournaments
                    </button>
                </div>
            )}
            {state.paused && <p role="status">Return online to check the bracket.</p>}
            {state.error && <p role="alert">Can’t verify the published tournaments.</p>}
            {ready &&
                state.entries.map((entry) => (
                    <Bracket key={entry.ref.tournamentId} entry={entry} destination={destination} />
                ))}
            {ready && !state.entries.length && <p>No published tournaments on this page.</p>}
            {ready && state.nextCursor && (
                <button type="button" onClick={() => void owner.loadMore()}>
                    Load more
                </button>
            )}
            {!ready && <a href={destination}>See tournaments in Relic Hunters ↗</a>}
        </>
    );
}

interface BracketProps extends TournamentsProps {
    readonly entry: TournamentCatalogEntry;
}

function Bracket({ entry, destination }: BracketProps) {
    const live = entry.matches?.some((match) => match.status === 'playing');
    return (
        <article aria-label={entry.title}>
            <h3>{entry.title}</h3>
            <p>{entry.status === 'registration' ? 'Registration open' : entry.status}</p>
            <ol>
                {entry.matches?.map((match) => (
                    <li key={match.slot}>
                        {match.slot} · {match.status === 'playing' ? <strong>Live</strong> : match.status}
                        {match.status === 'scheduled' && match.scheduledAtEpochMs !== null &&
                            ' · ' + clock.format(match.scheduledAtEpochMs)}
                        {match.result && ' · ' + match.result}
                    </li>
                ))}
            </ol>
            {live && <p>Preview the bracket first. Relic Hunters checks spectator access when you choose a match.</p>}
            <a href={toTournamentLink(destination, entry.ref)}>
                {live ? 'Preview live bracket in Relic Hunters ↗' : 'View in Relic Hunters ↗'}
            </a>
        </article>
    );
}
