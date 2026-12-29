import {
    lazy,
    Suspense,
    useLayoutEffect,
    useRef,
    useState,
    type RefObject
} from 'react';
import { createRoot } from 'react-dom/client';

import { configureAuthSessionStorage } from '@shared/api/auth.ts';

import type { PublicGame } from '../../../scripts/public-apps/read-public-games.ts';

import type { TournamentSource } from './tournaments.tsx';
import './arena.css';

declare const __LOCAL_MATCHES__: boolean;
declare const __GAMES__: readonly PublicGame[];

declare const __RELIC_SOURCE__: TournamentSource['mode'];
declare const __EYE_SOURCE__: TournamentSource['mode'];

const sources: TournamentSource[] = [];
for (const { gameKey, href, title } of __GAMES__) {
    if (href && (gameKey === 'ar-eye-hunter-v1' || gameKey === 'relic-hunters-v1')) {
        const mode = gameKey === 'ar-eye-hunter-v1' ? __EYE_SOURCE__ : __RELIC_SOURCE__;
        const local = gameKey === 'ar-eye-hunter-v1' ? 'http://127.0.0.1:5186' : 'http://127.0.0.1:5175';
        sources.push({ gameKey, title, destination: mode === 'local' ? local : href, mode });
    }
}

const parameters = new URLSearchParams(location.search);
const selected = sources.find((source) => source.mode !== 'off' && source.gameKey === parameters.get('source'));
// Configure storage before the document's single browser client can read a session.
if (selected) {
    configureAuthSessionStorage(selected.gameKey === 'ar-eye-hunter-v1' ? 'session' : 'local');
}
const Tournaments = __RELIC_SOURCE__ === 'off' && __EYE_SOURCE__ === 'off'
    ? null
    : lazy(() => import('./tournaments.tsx'));

const LiveGames = __LOCAL_MATCHES__ && location.hostname === '127.0.0.1'
    ? lazy(() => import('./live-games.tsx'))
    : null;

function Arena() {
    const search = useRef<HTMLInputElement>(null);
    const [query, setQuery] = useState(() => parameters.get('q') ?? '');
    const filter = query.trim().toLowerCase();
    const games = __GAMES__.filter((game) =>
        [game.title, game.app].some((name) => name.toLowerCase().includes(filter))
    );

    function changeSearch(value: string) {
        const next = new URLSearchParams();
        if (value) {
            next.set('q', value);
        }
        if (selected) {
            next.set('source', selected.gameKey);
        }
        history.replaceState(null, '', location.pathname + (next.size ? '?' + next : ''));
        setQuery(value);
    }

    return (
        <main>
            <header>
                <svg width="36" height="32" viewBox="0 0 36 32" aria-hidden="true">
                    <path fill="currentColor" d="M0 30 15 2h7L7 30zm14 0 10-19 11 19h-8l-3-6-3 6z" />
                </svg>
                Rallar Arena
            </header>
            <section aria-labelledby="discover">
                <Search query={query} changeSearch={changeSearch} search={search} />
                <div className="games">
                    {games.map((game) => <Game key={game.gameKey} {...game} />)}
                </div>
                {!games.length && (
                    <div className="empty">
                        <h2 role="status">No games found</h2>
                        <button
                            onClick={() => {
                                changeSearch('');
                                search.current?.focus();
                            }}
                        >
                            Clear search
                        </button>
                    </div>
                )}
            </section>
            {LiveGames && (
                <Suspense fallback={<p role="status">Opening match listings…</p>}>
                    <LiveGames games={__GAMES__} visibleGames={games} />
                </Suspense>
            )}
            {sources.map((source) => <TournamentSection key={source.gameKey} source={source} query={query} />)}
        </main>
    );
}

interface TournamentSectionProps {
    readonly source: TournamentSource;
    readonly query: string;
}

function TournamentSection({ source, query }: TournamentSectionProps) {
    const { title, gameKey, mode, destination } = source;
    return (
        <section className="tournaments" id={gameKey} aria-label={title + ' tournaments'}>
            <h2>{title} tournaments</h2>
            <p>
                Published brackets are visible to signed-in players in the default {title}{' '}
                workspace. Registration happens in the game.
            </p>
            {!Tournaments || mode === 'off'
                ? <a href={destination}>See tournaments in {title} ↗</a>
                : source === selected
                ? (
                    <Suspense fallback={<p role="status">Opening tournaments…</p>}>
                        <Tournaments {...source} />
                    </Suspense>
                )
                : (
                    <form method="get" action={'/#' + gameKey}>
                        {query && <input type="hidden" name="q" value={query} />}
                        <button type="submit" name="source" value={gameKey}>Browse tournaments</button>
                    </form>
                )}
        </section>
    );
}

interface SearchProps {
    readonly query: string;
    readonly search: RefObject<HTMLInputElement | null>;
    changeSearch(value: string): void;
}

function Search({ query, changeSearch, search }: SearchProps) {
    return (
        <div className="controls">
            <h1 id="discover">Discover games</h1>
            <label>
                <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true">
                    <circle cx="10" cy="10" r="7" />
                    <path d="m15 15 6 6" />
                </svg>
                <input
                    type="search"
                    aria-label="Search games"
                    ref={search}
                    placeholder="Search games"
                    value={query}
                    onChange={(event) => changeSearch(event.currentTarget.value)}
                />
            </label>
        </div>
    );
}

function Game({ gameKey, title, app, artwork, description, action, href }: PublicGame) {
    const link = useRef<HTMLAnchorElement>(null);
    const [broken, setBroken] = useState(false);

    useLayoutEffect(() => {
        const saved = history.state;
        if (saved?.gameKey === gameKey && Number.isFinite(saved.scrollY)) {
            link.current?.focus({ preventScroll: true });
            window.scrollTo(0, saved.scrollY);
        }
    }, [gameKey]);

    return (
        <article>
            <div className="art">
                {artwork && !broken
                    ? <img src={artwork} alt="" onError={() => setBroken(true)} />
                    : <span aria-hidden="true">{title[0]}</span>}
            </div>
            <div className="info">
                <h2>{title}</h2>
                <p>{description}</p>
                {app !== title && <p className="parent">{href ? `Choose ${title} in ${app}.` : app}</p>}
                {href && action
                    ? (
                        <a
                            href={href}
                            ref={link}
                            onClick={() => history.replaceState({ gameKey, scrollY: window.scrollY }, '')}
                        >
                            {action}
                            <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true">
                                <path d="M4 12h16m-7-7 7 7-7 7" />
                            </svg>
                        </a>
                    )
                    : action && <strong>Currently unavailable</strong>}
            </div>
        </article>
    );
}

const root = document.getElementById('arena');
if (root) {
    createRoot(root).render(<Arena />);
}
