import { CatalogueBrand } from '@shared-react/game-catalogue/game-catalogue.tsx';
import { GameInvitations } from '@shared-react/temporary-game/game-invitations.tsx';
import { RoomMatchViewing } from '@shared-react/temporary-game/room-match-viewing.tsx';
import { GuestEntry, SeatedGame } from '@shared-react/temporary-game/temporary-game.tsx';
import { useRoomMatch } from '@shared-react/temporary-game/use-room-match.ts';
import { readTemporaryGameCourt, type TemporaryGameSeat } from '@shared-web/game/temporary-game-seat.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import { cardsScope, heartsRulesId, publicArtwork, publicDescription } from '../public-description.ts';
import { HeartsPractice } from './hearts-practice.tsx';
import { HeartsRoom } from './hearts-room.tsx';
import { HeartsRules, Rules } from './hearts/hand-controls.tsx';
import { toPublicHearts, type PublicHearts } from './hearts/public-hearts.ts';
import { computeHeartsRanks, findHeartsDeal, replayHeartsMatch } from './hearts/replay-hearts-match.ts';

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
    const match = useRoomMatch(seat, matchOptions);
    return (
        <>
            {match && (
                <RoomMatchViewing
                    match={match}
                    room={seat.roomRef}
                    toView={toView}
                    whatViewersSee="Viewers see the cards on the table, the last trick, whose turn it is and the scores. They never see a hand, a card that somebody passed, or a name."
                    viewerPage="/watch"
                />
            )}
            {match ? <HeartsRoom {...match} isCourt={!!seat.court} /> : <p role="status">Checking your seat…</p>}
            {match && !match.seatEnd && seat.invitationSecret && <GameInvitations seat={seat} />}
        </>
    );
}

function toView(moves: readonly RoomMoveList.Move[]): PublicHearts {
    return toPublicHearts(replayHeartsMatch(moves));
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
