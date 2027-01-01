import {
    useLayoutEffect,
    useRef,
    useState,
    type Dispatch,
    type SetStateAction
} from 'react';

import { AccountSignIn } from '@shared-react/game-publication/account-sign-in.tsx';
import { useGamePublication } from '@shared-react/game-publication/use-game-publication.ts';
import { GameMessagesContext } from '@shared-react/temporary-game/game-messages.ts';
import { gameTranslations } from '@shared-react/temporary-game/game-translations.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { decodeGamePublications, gamePublicationPath } from '@shared/api/discovery/game-publication.ts';
import type { GroupScope } from '@shared/api/group-types.ts';

import type { PublicGame } from '../../../scripts/public-apps/read-public-games.ts';

import { beaconScope } from '../../rallar-party/beacon-protocol.ts';
import type { BeaconLanguage } from '../../rallar-party/src/beacon-catalogue.ts';
import { FavoriteProfile } from './favorite-scope.ts';
import { arenaLanguage } from './game.tsx';
import { liveText } from './live-text.ts';

const localGames = new Map([
    ['rallar-cards/hearts', {
        applicationId: 'rallar-cards',
        workspaceId: 'default',
        gameUrl: 'http://127.0.0.1:5381/'
    }],
    ['rallar-party/beacon-dash', { ...beaconScope, gameUrl: 'http://127.0.0.1:5282/beacon-dash' }],
    ['rallar-party/trivia', {
        applicationId: 'rallar-party',
        workspaceId: 'default',
        gameUrl: 'http://127.0.0.1:5282/'
    }]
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
    readonly language: BeaconLanguage;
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
    readonly language: BeaconLanguage;
    readonly baseUrl: string;
    readonly path: string;
    readonly gameUrl: string;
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
        const visible = visibleGames.some((entry) => entry.gameKey === gameKey);
        hasVisibleSource ||= visible;
        sources.push(
            <LiveSource
                key={gameKey}
                gameKey={gameKey}
                title={title}
                visible={visible}
                source={game}
                select={select}
                setExhibitions={setExhibitions}
            />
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

interface LiveSourceProps extends ExhibitionControls {
    readonly gameKey: string;
    readonly title: string;
    readonly visible: boolean;
    readonly source: GroupScope & { readonly gameUrl: string; };
}

function LiveSource({ gameKey, title, visible, source, select, setExhibitions }: LiveSourceProps) {
    const { gameUrl, ...scope } = source;
    const baseUrl = '/' + gameKey.split('/')[0];
    const language = arenaLanguage(gameKey);
    const text = liveText[language];
    return (
        <section
            hidden={!visible}
            className="tournaments"
            lang={language}
            aria-label={text.matches(title)}
        >
            <h2>{text.live(title)}</h2>
            <p>{text.access(title)}</p>
            <GameMessagesContext.Provider value={gameTranslations[language]}>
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
                                    language={language}
                                    onUnauthorized={onUnauthorized}
                                    title={title}
                                    setExhibitions={setExhibitions}
                                    select={select}
                                    gameUrl={gameUrl}
                                    session={session}
                                    baseUrl={baseUrl}
                                    path={gamePublicationPath(scope) + '/publications'}
                                />
                            )}
                        </>
                    )}
                </AccountSignIn>
            </GameMessagesContext.Provider>
        </section>
    );
}

function MatchList(
    { language, session, onUnauthorized, title, baseUrl, path, gameUrl, select, setExhibitions }: MatchListProps
) {
    const text = liveText[language];
    const result = useGamePublication({ session, baseUrl, path, onUnauthorized, decode: decodeGamePublications });
    const [search, setSearch] = useState('');
    const query = search.trim().toLowerCase();
    const visible = result?.publications.filter((game) =>
        !query || game.aliases.some((alias) => alias.toLowerCase().includes(query))
    );
    return (
        <>
            <label>
                {text.find}
                <input
                    type="search"
                    autoComplete="off"
                    value={search}
                    onChange={(event) => setSearch(event.currentTarget.value)}
                />
            </label>
            {!visible && <p role="status">{text.waiting}</p>}
            {visible?.length === 0 && <p role="status">{query ? text.noAliases : text.empty}</p>}
            {visible?.map((game) => (
                <article key={game.id}>
                    <h3>{title}</h3>
                    <p>{text.progress}</p>
                    {game.aliases.length > 0 && <p>{game.aliases.join(', ')}</p>}
                    {game.watch
                        ? <a href={gameUrl + '?watch=' + game.id} referrerPolicy="no-referrer">{text.watch(title)}</a>
                        : <p>{text.unavailable}</p>}
                    {game.exhibition && (
                        <ExhibitionButton
                            language={language}
                            href={gameUrl + '?exhibition=' + game.id}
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

function ExhibitionButton({ language, href, title, select, setExhibitions }: ExhibitionLink & ExhibitionControls) {
    const button = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        if (!button.current) {
            return;
        }
        const exhibition = { href, title, language, button: button.current };
        setExhibitions((current) => [...current, exhibition]);
        return () => setExhibitions((current) => current.filter((item) => item !== exhibition));
    }, [href, title, language, setExhibitions]);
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
    const language = current?.language ?? 'en';
    const text = liveText[language];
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
            lang={language}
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
                            <p>{text.viewing(index + 1, exhibitions.length)}</p>
                            <a href={current.href} target="_blank" rel="noopener noreferrer">
                                {text.exhibition(current.title)}
                            </a>
                        </>
                    )
                    : <p>This exhibition is unavailable.</p>}
            </div>
            <form method="dialog">
                <button type="button" disabled={!canRotate} onClick={() => rotate(-1)}>← {text.previous}</button>
                <button type="button" disabled={!canRotate} onClick={() => rotate(1)}>{text.next} →</button>
                <button>{text.close}</button>
            </form>
        </dialog>
    );
}
