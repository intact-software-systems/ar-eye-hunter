import {
    lazy,
    Suspense,
    useLayoutEffect,
    useRef,
    useState,
    type RefObject
} from 'react';
import { createRoot } from 'react-dom/client';

import type { PublicGame } from '../../../scripts/public-apps/read-public-games.ts';

import './arena.css';

declare const __GAMES__: readonly PublicGame[];

declare const __RELIC_SOURCE__: string;
const Tournaments = __RELIC_SOURCE__ === 'off' ? null : lazy(() => import('./tournaments.tsx'));
const relic = __GAMES__.find((game) => game.gameKey === 'relic-hunters-v1');

function Arena() {
    const search = useRef<HTMLInputElement>(null);
    const [show, setShow] = useState(false);
    const [query, setQuery] = useState(() => new URLSearchParams(location.search).get('q') ?? '');
    const filter = query.trim().toLowerCase();
    const games = __GAMES__.filter((game) =>
        [game.title, game.app].some((name) => name.toLowerCase().includes(filter))
    );

    function changeSearch(value: string) {
        history.replaceState(null, '', location.pathname + (value ? '?' + new URLSearchParams({ q: value }) : ''));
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
            {relic?.href && (
                <section className="tournaments" aria-label="Relic Hunters tournaments">
                    <h2>Relic Hunters tournaments</h2>
                    <p>
                        Published brackets are visible to signed-in players in Relic Hunters. Registration happens in
                        the game.
                    </p>
                    {!Tournaments ? <a href={relic.href}>See tournaments in Relic Hunters ↗</a> : show
                        ? (
                            <Suspense fallback={<p role="status">Opening tournaments…</p>}>
                                <Tournaments destination={relic.href} />
                            </Suspense>
                        )
                        : <button type="button" onClick={() => setShow(true)}>Browse tournaments</button>}
                </section>
            )}
        </main>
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
                {app !== title && <p className="parent">Choose {title} in {app}.</p>}
                {href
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
                    : <strong>Currently unavailable</strong>}
            </div>
        </article>
    );
}

const root = document.getElementById('arena');
if (root) {
    createRoot(root).render(<Arena />);
}
