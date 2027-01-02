import { useMemo } from 'react';

import { CatalogueBrand } from '@shared-react/game-catalogue/game-catalogue.tsx';
import { useRoomMatch } from '@shared-react/room-match/use-room-match.ts';
import { GameInvitations } from '@shared-react/temporary-game/game-invitations.tsx';
import { GuestEntry, SeatedGame } from '@shared-react/temporary-game/temporary-game.tsx';
import { toTemporaryGamePlace } from '@shared-react/temporary-game/to-temporary-game-place.ts';
import { readTemporaryGameCourt, type TemporaryGameSeat } from '@shared-web/game/temporary-game-seat.ts';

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
                    publication={false}
                    catalogue={cardLibrary}
                >
                    {(entry) => (
                        <SeatedGame entry={entry} scope={cardsScope}>
                            {(seat) => <HeartsSeat seat={seat} />}
                        </SeatedGame>
                    )}
                </GuestEntry>
                <Rules />
            </div>
        </div>
    );
}

function HeartsSeat({ seat }: { readonly seat: TemporaryGameSeat; }) {
    const place = useMemo(() => toTemporaryGamePlace(seat), [seat]);
    const match = useRoomMatch(place, matchOptions);
    return (
        <>
            {match ? <HeartsRoom {...match} isCourt={!!seat.court} /> : <p role="status">Checking your seat…</p>}
            {match && !match.seatEnd && seat.invitationSecret && <GameInvitations seat={seat} />}
        </>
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
