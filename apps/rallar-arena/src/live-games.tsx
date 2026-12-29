import { useState } from 'react';

import { AccountSignIn } from '@shared-react/account-sign-in.tsx';
import { useGamePublication } from '@shared-react/use-game-publication.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { decodeGamePublications, gamePublicationPath } from '@shared/api/game-publication.ts';

import type { PublicGame } from '../../../scripts/public-apps/read-public-games.ts';

const localGames = new Map([
    ['rallar-cards/hearts', { applicationId: 'rallar-cards', workspaceId: 'default', origin: 'http://127.0.0.1:5381' }],
    ['rallar-party/trivia', { applicationId: 'rallar-party', workspaceId: 'default', origin: 'http://127.0.0.1:5282' }]
]);

export default function LiveGames(
    { games, visibleGames }: { readonly games: readonly PublicGame[]; readonly visibleGames: readonly PublicGame[]; }
) {
    return games.map(({ gameKey, title }) => {
        const game = localGames.get(gameKey);
        if (!game) {
            return null;
        }
        const { origin, ...scope } = game;
        const visible = visibleGames.some((entry) => entry.gameKey === gameKey);
        const baseUrl = '/' + scope.applicationId;
        return (
            <section hidden={!visible} key={gameKey} className="tournaments" aria-label={title + ' matches'}>
                <h2>Live {title}</h2>
                <p>
                    Sign in to the default {title}{' '}
                    workspace to see matches shared by every player. The game checks your access again when you open it.
                </p>
                <AccountSignIn baseUrl={baseUrl} scope={scope}>
                    {(session) =>
                        visible && (
                            <MatchList
                                title={title}
                                origin={origin}
                                session={session}
                                baseUrl={baseUrl}
                                path={gamePublicationPath(scope) + '/publications'}
                            />
                        )}
                </AccountSignIn>
            </section>
        );
    });
}

interface MatchListProps {
    readonly session: AuthSession;
    readonly title: string;
    readonly baseUrl: string;
    readonly path: string;
    readonly origin: string;
}

function MatchList({ session, title, baseUrl, path, origin }: MatchListProps) {
    const result = useGamePublication({ session, baseUrl, path, decode: decodeGamePublications });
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
                        <a href={origin + '/?exhibition=' + game.id} referrerPolicy="no-referrer">Open exhibition</a>
                    )}
                </article>
            ))}
        </>
    );
}
