import {
    useLayoutEffect,
    useRef,
    useState,
    type Dispatch,
    type SetStateAction
} from 'react';

import { AccountSignIn } from '@shared-react/game-publication/account-sign-in.tsx';
import { useGamePublication } from '@shared-react/game-publication/use-game-publication.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { decodeGamePublications, gamePublicationPath } from '@shared/api/discovery/game-publication.ts';

import type { PublicGame } from '../../../scripts/public-apps/read-public-games.ts';

import { FavoriteProfile } from './favorite-scope.ts';

const localGames = new Map([
    ['rallar-party/trivia', { applicationId: 'rallar-party', workspaceId: 'default', origin: 'http://127.0.0.1:5282' }]
]);

const emptyListings = (
    <div className="tournaments">
        <h2>Live matches</h2>
        <p role="status">No live listings for these games.</p>
        <a href="#games">Back to games</a>
    </div>
);

interface ExhibitionLink {
    readonly href: string;
    readonly title: string;
}

interface Exhibition extends ExhibitionLink {
    readonly button: HTMLButtonElement;
}

interface LiveGamesProps {
    readonly games: readonly PublicGame[];
    readonly visibleGames: readonly PublicGame[];
}

interface ExhibitionControls {
    readonly select: (href: string) => void;
    readonly setExhibitions: Dispatch<SetStateAction<readonly Exhibition[]>>;
}

interface MatchListProps extends ExhibitionControls {
    readonly session: AuthSession;
    readonly onUnauthorized: (rejected: AuthSession) => void;
    readonly title: string;
    readonly baseUrl: string;
    readonly path: string;
    readonly origin: string;
}

interface ArenaTvProps {
    readonly exhibitions: readonly Exhibition[];
    readonly selection: string;
    readonly select: (href: string | undefined) => void;
}

export default function LiveGames({ games, visibleGames }: LiveGamesProps) {
    const [selection, select] = useState<string>();
    const [exhibitions, setExhibitions] = useState<readonly Exhibition[]>([]);

    const sources = [];
    let hasVisibleSource = false;
    for (const { gameKey, title } of games) {
        const game = localGames.get(gameKey);
        if (!game) {
            continue;
        }
        const { origin, ...scope } = game;
        const visible = visibleGames.some((entry) => entry.gameKey === gameKey);
        hasVisibleSource ||= visible;
        const baseUrl = '/' + scope.applicationId;
        sources.push(
            <section hidden={!visible} key={gameKey} className="tournaments" aria-label={title + ' matches'}>
                <h2>Live {title}</h2>
                <p>
                    Sign in to the default {title}{' '}
                    workspace to see matches shared by every player. The game checks your access again when you open it.
                </p>
                <AccountSignIn baseUrl={baseUrl} scope={scope}>
                    {(session, onUnauthorized) => (
                        <>
                            <FavoriteProfile
                                gameKey={gameKey}
                                title={title}
                                baseUrl={baseUrl}
                                {...scope}
                                session={session}
                            />
                            {visible && (
                                <MatchList
                                    onUnauthorized={onUnauthorized}
                                    title={title}
                                    setExhibitions={setExhibitions}
                                    select={select}
                                    origin={origin}
                                    session={session}
                                    baseUrl={baseUrl}
                                    path={gamePublicationPath(scope) + '/publications'}
                                />
                            )}
                        </>
                    )}
                </AccountSignIn>
            </section>
        );
    }

    return (
        <>
            {sources}
            {!hasVisibleSource && emptyListings}
            {selection && <ArenaTv exhibitions={exhibitions} selection={selection} select={select} />}
        </>
    );
}

function MatchList({ session, onUnauthorized, title, baseUrl, path, origin, select, setExhibitions }: MatchListProps) {
    const result = useGamePublication({ session, baseUrl, path, onUnauthorized, decode: decodeGamePublications });
    const [search, setSearch] = useState('');
    const query = search.trim().toLowerCase();
    const visible = result?.publications.filter((game) =>
        !query || game.aliases.some((alias) => alias.toLowerCase().includes(query))
    );
    return (
        <>
            <label>
                Find a public alias<input
                    type="search"
                    autoComplete="off"
                    value={search}
                    onChange={(event) => setSearch(event.currentTarget.value)}
                />
            </label>
            {!visible && <p role="status">Waiting for verified listings…</p>}
            {visible?.length === 0 && <p role="status">{query ? 'No matching aliases.' : 'No public matches.'}</p>}
            {visible?.map((game) => (
                <article key={game.id}>
                    <h3>{title}</h3>
                    <p>In progress · No player seats</p>
                    {game.aliases.length > 0 && <p>{game.aliases.join(', ')}</p>}
                    {game.watch
                        ? <a href={origin + '/?watch=' + game.id} referrerPolicy="no-referrer">Watch {title}</a>
                        : <p>Watch unavailable</p>}
                    {game.exhibition && (
                        <ExhibitionButton
                            href={origin + '/?exhibition=' + game.id}
                            title={title}
                            select={select}
                            setExhibitions={setExhibitions}
                        />
                    )}
                </article>
            ))}
        </>
    );
}

function ExhibitionButton({ href, title, select, setExhibitions }: ExhibitionLink & ExhibitionControls) {
    const button = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        if (!button.current) {
            return;
        }
        const exhibition = { href, title, button: button.current };
        setExhibitions((current) => [...current, exhibition]);
        return () => setExhibitions((current) => current.filter((item) => item !== exhibition));
    }, [href, title, setExhibitions]);
    return <button ref={button} aria-haspopup="dialog" onClick={() => select(href)}>Arena TV</button>;
}

function useArenaTvDialog(current: Exhibition | undefined, canRotate: boolean) {
    const dialog = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        const element = dialog.current;
        if (!element?.open) {
            element?.showModal();
        }
        element?.querySelector<HTMLElement>('a, button:enabled')?.focus();
    }, [current, canRotate]);
    return dialog;
}

function ArenaTv({ exhibitions, selection, select }: ArenaTvProps) {
    const opener = useRef(selection);
    const index = exhibitions.findIndex(({ href }) => href === selection);
    const current = exhibitions[index];
    const canRotate = exhibitions.length > (current ? 1 : 0);
    const dialog = useArenaTvDialog(current, canRotate);

    function rotate(direction: number) {
        if (canRotate) {
            const from = index < 0 && direction < 0 ? 0 : index;
            select(exhibitions[(from + direction + exhibitions.length) % exhibitions.length].href);
        }
    }

    return (
        <dialog
            className="tv"
            aria-label="Arena TV"
            ref={dialog}
            onClose={() => {
                select(undefined);
                // Refreshing listings can replace the button remembered by the browser.
                exhibitions.find(({ href }) => href === opener.current)?.button.focus();
            }}
            onKeyDown={(event) => {
                if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                    event.preventDefault();
                    rotate(event.key === 'ArrowRight' ? 1 : -1);
                }
            }}
        >
            <h2>Arena TV</h2>
            <div aria-live="polite">
                {current
                    ? (
                        <>
                            <p>
                                Exhibition {index + 1} of {exhibitions.length}{' '}
                                · Sign in with the game to view in a new tab.
                            </p>
                            <a href={current.href} target="_blank" rel="noopener noreferrer">
                                Open {current.title} exhibition ↗
                            </a>
                        </>
                    )
                    : <p>This exhibition is unavailable.</p>}
            </div>
            <form method="dialog">
                <button type="button" disabled={!canRotate} onClick={() => rotate(-1)}>← Previous</button>
                <button type="button" disabled={!canRotate} onClick={() => rotate(1)}>Next →</button>
                <button>Close</button>
            </form>
        </dialog>
    );
}
