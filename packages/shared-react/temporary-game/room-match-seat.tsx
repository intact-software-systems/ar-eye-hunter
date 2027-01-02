import { useContext, type ReactNode } from 'react';

import type { RallarRoomMatch } from '@shared-web/browser/rooms/move-list/rallar-room-match.ts';
import type { TemporaryGameSeat } from '@shared-web/game/temporary-game-seat.ts';

import { GameInvitations } from './game-invitations.tsx';
import { GameMessagesContext } from './game-messages.ts';
import { useRoomMatch, type RoomMatch } from './use-room-match.ts';

interface RoomMatchSeatProps {
    readonly seat: TemporaryGameSeat;
    /** The same object as long as the rules stay the same. */
    readonly options: Omit<RallarRoomMatch.Options, 'matchId' | 'place'>;
    readonly children: (match: RoomMatch) => ReactNode;
}

/** The match of this page's room, and below it the room's invitations while the page may show them. */
export function RoomMatchSeat({ seat, options, children }: RoomMatchSeatProps) {
    const text = useContext(GameMessagesContext);
    const match = useRoomMatch(seat, options);
    if (!match) {
        return <p role="status">{text.checkingSeat}</p>;
    }
    return (
        <>
            {children(match)}
            {!match.seatEnd && seat.invitationSecret && <GameInvitations seat={seat} />}
        </>
    );
}
