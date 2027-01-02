import { CatalogueBrand } from '@shared-react/game-catalogue/game-catalogue.tsx';
import { RoomMatchSeat } from '@shared-react/temporary-game/room-match-seat.tsx';
import { GuestEntry, SeatedGame } from '@shared-react/temporary-game/temporary-game.tsx';
import { readTemporaryGameCourt } from '@shared-web/game/temporary-game-seat.ts';

import { cardsScope, heartsRulesId, publicArtwork, publicDescription } from '../public-description.ts';
import { HeartsPractice } from './hearts-practice.tsx';
import { HeartsRoom } from './hearts-room.tsx';
import { HeartsRules, Rules } from './hearts/hand-controls.tsx';
import { computeHeartsRanks, findHeartsDeal } from './hearts/replay-hearts-match.ts';

const court = readTemporaryGameCourt();

export function HeartsEntry() {
    if (court === null) {
        return <main role="alert">This link is invalid. Reopen Hearts from Game Night.</main>;
    }
    if (new URLSearchParams(location.search).has('practice')) {
        return <HeartsPractice />;
    }
    return (
        <div className="game-catalogue">
            <CatalogueBrand name="Rallar Cards" />
            <div className="cards">
                <section className="intro">
                    <h1>{publicDescription.name}</h1>
                    <span>{publicDescription.capacity} players · Invitation only</span>
                </section>
                <GuestEntry
                    court={court}
                    scope={cardsScope}
                    capacity={publicDescription.capacity}
                    hostLabel={'Host ' + publicDescription.name}
                    catalogue={cardLibrary}
                >
                    {(entry) => (
                        <SeatedGame entry={entry} scope={cardsScope}>
                            {(seat) => (
                                <RoomMatchSeat seat={seat} options={matchOptions}>
                                    {(match) => <HeartsRoom {...match} />}
                                </RoomMatchSeat>
                            )}
                        </SeatedGame>
                    )}
                </GuestEntry>
                <Rules />
            </div>
        </div>
    );
}

const matchOptions = { rulesId: heartsRulesId, computeRanks: computeHeartsRanks, findDeal: findHeartsDeal };

const cardLibrary = {
    title: 'Card library',
    actions: <a href="/?practice">Solo practice</a>,
    rules: <HeartsRules />,
    host: {
        title: publicDescription.name,
        category: 'Trick-taking · ' + publicDescription.capacity + ' players',
        image: publicArtwork,
        description: 'Pass three cards and dodge the queen.'
    }
};
