import { GameInvitations } from '@shared-react/temporary-game/game-invitations.tsx';
import { useRoomMatch } from '@shared-react/temporary-game/use-room-match.ts';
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
    const match = useRoomMatch(seat, matchOptions);
    return (
        <>
            {match
                ? <TriviaRoom {...match} isCourt={!!seat.court} />
                : <p role="status">Checking your seat…</p>}
            {match && !match.seatEnd && seat.invitationSecret && <GameInvitations seat={seat} />}
        </>
    );
}
