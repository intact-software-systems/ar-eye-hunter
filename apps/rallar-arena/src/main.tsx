import {
    lazy,
    Suspense,
    useRef,
    useState,
    type RefObject
} from 'react';
import { createRoot } from 'react-dom/client';

import { CatalogueBrand, CatalogueHeading } from '@shared-react/game-catalogue/game-catalogue.tsx';
import { configureAuthSessionStorage } from '@shared/api/auth.ts';

import type { PublicGame } from '../../../scripts/public-apps/read-public-games.ts';

import {
    FavoriteSources,
    toFavoriteScope,
    type FavoriteSource
} from './favorite-scope.ts';
import { Game } from './game.tsx';
import type { TournamentSource } from './tournaments.tsx';
import { useFavorites } from './use-favorites.ts';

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
    const [query, setQuery] = useState(() => parameters.get('q') ?? '');
    const filter = query.trim().toLowerCase();
    const games = __GAMES__.filter((game) =>
        [game.title, game.app].some((name) => name.toLowerCase().includes(filter))
    );

    const [profiles, setProfiles] = useState<readonly FavoriteSource[]>([]);
    const active = profiles.findLast((profile) => profile.username !== undefined);
    const waiting = selected && !profiles.some((profile) => profile.gameKey === selected.gameKey);
    const scope = waiting ? undefined : active?.scope ?? toFavoriteScope(undefined);

    return (
        <>
            <CatalogueBrand name="Rallar Arena" />
            <main className="catalogue-page">
                <CatalogueHeading
                    title={LiveGames ? 'Watch live' : 'Discover games'}
                    note="Only public games appear here."
                >
                    <a href="#games">Games</a>
                    {LiveGames && <a href="#matches">Matches</a>}
                    {sources.length > 0 && <a href={'#' + sources[0].gameKey}>Tournaments</a>}
                    <a href="/apps/">All apps</a>
                </CatalogueHeading>
                <Catalogue key={scope} scope={scope} active={active} games={games} query={query} setQuery={setQuery} />
                <FavoriteSources value={setProfiles}>
                    {LiveGames && (
                        <div id="matches">
                            <Suspense fallback={<p role="status">Opening match listings…</p>}>
                                <LiveGames games={__GAMES__} visibleGames={games} />
                            </Suspense>
                        </div>
                    )}
                    {sources.map((source) => <TournamentSection key={source.gameKey} source={source} query={query} />)}
                </FavoriteSources>
            </main>
        </>
    );
}

interface CatalogueProps {
    readonly scope: string | undefined;
    readonly active: FavoriteSource | undefined;
    readonly games: readonly PublicGame[];
    readonly query: string;
    readonly setQuery: (query: string) => void;
}

function Catalogue({ scope, active, games, query, setQuery }: CatalogueProps) {
    const search = useRef<HTMLInputElement>(null);
    const favorites = useFavorites(scope);
    const ordered = games.toSorted((a, b) =>
        Number(favorites.saved.has(b.gameKey)) - Number(favorites.saved.has(a.gameKey))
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
        <section aria-label="Games" id="games">
            <Search query={query} changeSearch={changeSearch} search={search} />
            <p role="status" className="favorites">
                {favorites.error || (active
                    ? 'Favorites first on this browser · ' + active.title + ' · ' + active.username
                    : scope
                    ? 'Guest favorites first on this browser'
                    : 'Opening favorites…')}
            </p>
            <div className="catalogue-grid">
                {ordered.map((game) => <Game key={game.gameKey} {...game} favorites={favorites} />)}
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

const root = document.getElementById('arena');
if (root) {
    createRoot(root).render(<Arena />);
}
