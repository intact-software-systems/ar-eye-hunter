import { GameInvitations } from '@shared-react/temporary-game/game-invitations.tsx';
import { useRoomMatch } from '@shared-react/temporary-game/use-room-match.ts';
import { useRoomPeople } from '@shared-react/temporary-game/use-room-people.ts';
import type { TemporaryGameSeat } from '@shared-web/game/temporary-game-seat.ts';

import { triviaRulesId } from '../public-description.ts';
import { minimumPlayers } from '../trivia.ts';
import { computeTriviaRanks } from './replay-trivia.ts';
import { TriviaRoom } from './trivia-room.tsx';

const matchOptions = { rulesId: triviaRulesId, minimumPlayers, computeRanks: computeTriviaRanks };

/** The quiz of this page's room. */
export function TriviaSeat({ seat }: { readonly seat: TemporaryGameSeat; }) {
    const match = useRoomMatch(seat, matchOptions);
    const people = useRoomPeople(seat.roomRef);
    return (
        <>
            {match
                ? <TriviaRoom {...match} people={people} isCourt={!!seat.court} />
                : <p role="status">Checking your seat…</p>}
            {match && !match.seatEnd && seat.invitationSecret && <GameInvitations seat={seat} />}
        </>
    );
}
