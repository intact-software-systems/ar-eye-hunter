import { rejoinTemporaryGame, type TemporaryGameSeat } from '@shared-web/game/temporary-game-seat.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';

import type { RoomMatchPlace } from '../room-match/use-room-match.ts';

/** The seat's match is the court's own, and in a private room one after another. */
export function toTemporaryGamePlace(seat: TemporaryGameSeat): RoomMatchPlace {
    return {
        roomRef: seat.roomRef,
        sessionId: seat.sessionId,
        matchId: seat.court?.matchId ?? null,
        rejoin: (signal) => rejoinTemporaryGame(seat, signal),
        seatEnd: toSeatEnd(seat)
    };
}

/** The server names no cause. Most seats in a private room end with the room, and the others are told how it works too. */
function toSeatEnd({ court }: TemporaryGameSeat): string {
    return court
        ? 'Your seat at this table has ended.'
        : `Your seat in this room has ended. A room lasts at most ${
            ROOM_GUEST_LIFETIME_MS / 3_600_000
        } hours. Exit the game to host or join another.`;
}
