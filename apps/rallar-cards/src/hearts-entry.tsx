import { CatalogueBrand, CatalogueCard } from '@shared-react/game-catalogue/game-catalogue.tsx';
import { GameInvitations } from '@shared-react/temporary-game/game-invitations.tsx';
import { PublicGameViewer } from '@shared-react/temporary-game/public-game-viewer.tsx';
import { hasPublicGameLink } from '@shared-react/temporary-game/temporary-game-link.ts';
import { GuestEntry, SeatedGame } from '@shared-react/temporary-game/temporary-game.tsx';
import { useRoomMatch } from '@shared-react/temporary-game/use-room-match.ts';
import { readTemporaryGameCourt, type TemporaryGameSeat } from '@shared-web/game/temporary-game-seat.ts';

import { heartsRulesId, publicArtwork, publicDescription } from '../public-description.ts';
import { HeartsPractice } from './hearts-practice.tsx';
import { HeartsRoom, renderPublicHearts } from './hearts-room.tsx';
import { HeartsRules, Rules } from './hearts/hand-controls.tsx';
import { scope } from './hearts/hearts-view.ts';
import { computeHeartsRanks, findHeartsDeal } from './hearts/replay-hearts-match.ts';

const watching = hasPublicGameLink(location.search);
const court = watching ? undefined : readTemporaryGameCourt();

export default function HeartsEntry() {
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
                {watching
                    ? <PublicGameViewer scope={scope} renderPublic={renderPublicHearts} />
                    : (
                        <GuestEntry
                            court={court}
                            scope={scope}
                            capacity={publicDescription.capacity}
                            hostLabel={'Host ' + publicDescription.name}
                            publication={false}
                            catalogue={cardLibrary}
                        >
                            {(entry) => (
                                <SeatedGame entry={entry} scope={scope}>
                                    {(seat) => <HeartsSeat seat={seat} />}
                                </SeatedGame>
                            )}
                        </GuestEntry>
                    )}
                <Rules />
            </div>
        </div>
    );
}

function HeartsSeat({ seat }: { readonly seat: TemporaryGameSeat; }) {
    const match = useRoomMatch(seat, matchOptions);
    return (
        <>
            {match ? <HeartsRoom {...match} isCourt={!!seat.court} /> : <p role="status">Checking your seat…</p>}
            {match && seat.invitationSecret && <GameInvitations seat={seat} />}
        </>
    );
}

const matchOptions = { rulesId: heartsRulesId, computeRanks: computeHeartsRanks, findDeal: findHeartsDeal };

const cardLibrary = {
    title: 'Card library',
    actions: <a href="/?practice">Solo practice</a>,
    rules: (
        <>
            <h2>Hearts</h2>
            <HeartsRules />
            <h2>Crazy Eights</h2>
            <p>Match the rank or suit, or play an eight to choose a suit. Empty your hand first to win.</p>
        </>
    ),
    host: {
        title: publicDescription.name,
        category: 'Trick-taking · ' + publicDescription.capacity + ' players',
        image: publicArtwork,
        description: 'Pass three cards and dodge the queen.'
    },
    otherGames: (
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
