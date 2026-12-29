import {
    useEffect,
    useState,
    type FormEvent
} from 'react';

import { rallar, type RallarAuthState } from '@shared-web/browser/rallar.ts';
import { RallarTournamentCatalog } from '@shared-web/browser/tournaments/rallar-tournament-catalog.ts';
import { toTournamentLink } from '@shared-web/browser/tournaments/tournament-link.ts';
import type { TournamentCatalogEntry } from '@shared/api/tournaments/tournament-catalog.ts';

import { ARENA_TOURNAMENT_SCOPE } from '../../../packages/ar-eye-hunter/arena-tournament-stream.ts';
import { toRelicRoomGroupRef } from '../../../packages/relic-hunters/src/protocol.ts';

import { FavoriteProfile } from './favorite-scope.ts';
import { PartyOffers } from './party-offers.tsx';

const { applicationId, workspaceId } = toRelicRoomGroupRef('scope');
const relicScope = { applicationId, workspaceId };
const start = { connect: true, refreshRooms: false, refreshPeople: false };
const clock = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export interface TournamentSource {
    readonly gameKey: 'ar-eye-hunter-v1' | 'relic-hunters-v1';
    readonly title: string;
    readonly mode: 'local' | 'hosted' | 'off';
    readonly destination: string;
}

interface TournamentView {
    readonly owner: RallarTournamentCatalog;
    readonly apiBaseUrl: string;
    readonly scope: typeof relicScope;
    readonly state: RallarTournamentCatalog.State;
    readonly pending: boolean;
    readonly error: string;
    readonly setPending: (pending: boolean) => void;
    readonly setError: (error: string) => void;
}

export default function Tournaments(source: TournamentSource) {
    const { title, destination } = source;
    const view = useTournamentView(source);
    const { owner, state, pending, error } = view;
    const [auth, setAuth] = useState<RallarAuthState>();
    useEffect(() => rallar.auth.onChange(setAuth), []);
    const ready = !pending && !error && !state.paused && !state.stale && state.status === 'ready' &&
        state.view === 'showcase';
    return (
        <>
            {auth && (
                <FavoriteProfile
                    gameKey={source.gameKey}
                    title={title}
                    baseUrl={view.apiBaseUrl}
                    {...view.scope}
                    session={auth.session}
                />
            )}
            {error && <p role="alert">{error}</p>}
            {(pending || state.status === 'loading') && <p role="status">Opening tournaments…</p>}
            {state.status === 'signed-out' && !pending && <SignIn title={title} view={view} />}
            {state.status !== 'signed-out' && (
                <div className="account">
                    <button type="button" disabled={pending} onClick={() => void changeAccountView(view, 'sign-out')}>
                        Sign out
                    </button>
                    <button
                        type="button"
                        disabled={pending || state.paused}
                        onClick={() => void changeAccountView(view, 'refresh')}
                    >
                        Refresh tournaments
                    </button>
                </div>
            )}
            {state.paused && <p role="status">Return online to check the bracket.</p>}
            {state.error && <p role="alert">Can’t verify the published tournaments.</p>}
            {import.meta.env.VITE_TEST_PARTY_OFFERS === 'true' && source.mode === 'local' &&
                source.gameKey === 'relic-hunters-v1' && state.status !== 'signed-out' &&
                ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) &&
                <PartyOffers scope={relicScope} />}
            {ready &&
                state.entries.map((entry) => {
                    const href = toTournamentLink(destination, entry.ref);
                    return <Bracket key={href} entry={entry} href={href} title={title} />;
                })}
            {ready && !state.entries.length && <p>No published tournaments on this page.</p>}
            {ready && state.nextCursor && (
                <button type="button" onClick={() => void owner.loadMore()}>
                    Load more
                </button>
            )}
            {!ready && <a href={destination}>See tournaments in {title} ↗</a>}
        </>
    );
}

function useTournamentView(source: TournamentSource): TournamentView {
    const { destination, gameKey, mode } = source;
    const local = mode === 'local';
    const eye = gameKey === 'ar-eye-hunter-v1';
    const scope = eye ? ARENA_TOURNAMENT_SCOPE : relicScope;
    const apiBaseUrl = eye
        ? (local ? 'http://127.0.0.1:8080' : 'https://ar-eye.rallar.intactss.com')
        : (local ? destination : 'https://relic.rallar.intactss.com');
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
                apiBaseUrl,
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
    }, [owner, scope, apiBaseUrl]);

    return { owner, state, pending, error, setPending, setError, apiBaseUrl, scope };
}

interface SignInProps {
    readonly title: string;
    readonly view: TournamentView;
}

function SignIn({ title, view }: SignInProps) {
    function authenticate(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        void changeAccountView(view, new FormData(event.currentTarget));
    }
    return (
        <form onSubmit={authenticate}>
            <label>
                Username<input name="username" autoComplete="username" required />
            </label>
            <label>
                Password<input type="password" name="password" autoComplete="current-password" required />
            </label>
            <button type="submit">Sign in to {title}</button>
        </form>
    );
}

async function changeAccountView(view: TournamentView, action: FormData | 'refresh' | 'sign-out') {
    view.setPending(true);
    view.setError('');
    try {
        if (action === 'sign-out') {
            await rallar.auth.logout();
        }
        else if (action === 'refresh') {
            await view.owner.refresh();
        }
        else {
            await rallar.auth.login({
                username: String(action.get('username')).trim(),
                password: String(action.get('password'))
            });
            await rallar.start(start);
            await view.owner.start();
        }
    }
    catch {
        view.setError(
            action === 'sign-out'
                ? 'Could not sign out. Try again.'
                : action === 'refresh'
                ? 'Could not refresh the catalogue.'
                : 'Could not open the catalogue. Check your account and connection.'
        );
    }
    finally {
        view.setPending(false);
    }
}

interface BracketProps {
    readonly title: string;
    readonly href: string;
    readonly entry: TournamentCatalogEntry;
}

function Bracket({ entry, title, href }: BracketProps) {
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
            {live && <p>Preview the bracket first. {title} controls match admission.</p>}
            <a href={href}>
                {live ? 'Preview live bracket in ' : 'View in '}
                {title} ↗
            </a>
        </article>
    );
}
