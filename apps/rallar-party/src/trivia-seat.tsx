import { RoomMatchSeat } from '@shared-react/temporary-game/room-match-seat.tsx';
import type { TemporaryGameSeat } from '@shared-web/game/temporary-game-seat.ts';

import { publicDescription, triviaRulesId } from '../public-description.ts';
import { computeTriviaRanks } from './replay-trivia.ts';
import { TriviaRoom } from './trivia-room.tsx';

const matchOptions = {
    rulesId: triviaRulesId,
    minimumPlayers: publicDescription.minimumPlayers,
    computeRanks: computeTriviaRanks
};

/** The quiz of this page's room. */
export function TriviaSeat({ seat }: { readonly seat: TemporaryGameSeat; }) {
    return (
        <RoomMatchSeat seat={seat} options={matchOptions}>
            {(match) => <TriviaRoom {...match} isCourt={!!seat.court} />}
        </RoomMatchSeat>
    );
}
