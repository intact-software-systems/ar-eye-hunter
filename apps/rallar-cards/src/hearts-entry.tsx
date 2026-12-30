import { CatalogueBrand, CatalogueCard } from '@shared-react/game-catalogue/game-catalogue.tsx';
import { hasPublicGameLink } from '@shared-react/temporary-game/temporary-game-link.ts';
import { TemporaryGame } from '@shared-react/temporary-game/temporary-game.tsx';
import { readTemporaryGameCourt } from '@shared-web/game/temporary-game-seat.ts';

import { publicArtwork, publicDescription } from '../public-description.ts';
import { HeartsPractice } from './hearts-practice.tsx';
import { HeartsRoom, renderPublicHearts } from './hearts-room.tsx';
import { Rules } from './hearts/hand-controls.tsx';
import { decodeHeartsView, scope } from './hearts/hearts-view.ts';

const watching = hasPublicGameLink(location.search);
const court = watching ? undefined : readTemporaryGameCourt();

export default function HeartsEntry({ eightsEnabled }: { readonly eightsEnabled: boolean; }) {
    if (court === null) {
        return <main role="alert">This link is invalid. Reopen Hearts from Game Night.</main>;
    }
    if (!watching && new URLSearchParams(location.search).has('practice')) {
        return <HeartsPractice />;
    }
    return (
        <div className="game-catalogue">
            <CatalogueBrand name="Rallar Cards" />
            <div className="cards">
                <section className="intro">
                    <h1>{publicDescription.name}</h1>
                    {!watching && <span>{publicDescription.capacity} players · Invitation only</span>}
                </section>
                <TemporaryGame
                    court={court}
                    scope={scope}
                    capacity={publicDescription.capacity}
                    gameTitle={publicDescription.name}
                    hostLabel={'Host ' + publicDescription.name}
                    decodeView={decodeHeartsView}
                    renderPublic={import.meta.env.VITE_GAME_PUBLICATION === 'true' ? renderPublicHearts : undefined}
                    catalogue={cardLibrary(eightsEnabled)}
                >
                    {(play) => <HeartsRoom {...play} />}
                </TemporaryGame>
                <Rules />
            </div>
        </div>
    );
}

function cardLibrary(eightsEnabled: boolean) {
    return {
        title: 'Card library',
        actions: <a href="/?practice">Solo practice</a>,
        rules: (
            <>
                <h2>Hearts</h2>
                <p>Pass three cards, follow suit and avoid penalty cards. {publicDescription.objective}</p>
                {eightsEnabled && (
                    <>
                        <h2>Crazy Eights</h2>
                        <p>Match the rank or suit, or play an eight to choose a suit. Empty your hand first to win.</p>
                    </>
                )}
            </>
        ),
        host: {
            title: publicDescription.name,
            category: 'Trick-taking · ' + publicDescription.capacity + ' players',
            image: publicArtwork,
            description: 'Pass three cards and dodge the queen.'
        },
        otherGames: eightsEnabled && (
            <CatalogueCard
                image="/eights.webp"
                title="Crazy Eights"
                category="Shedding · 4 players"
                description="Match a suit or play a wild eight."
                action="Open Crazy Eights"
                href="/eights"
            />
        )
    };
}
