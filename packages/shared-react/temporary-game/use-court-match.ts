import { useMemo } from 'react';

import type { RallarRoomMatch } from '@shared-web/browser/rooms/move-list/rallar-room-match.ts';
import { rejoinTemporaryGame, type TemporaryGameSeat } from '@shared-web/game/temporary-game-seat.ts';

import { useRoomMatch, type PlayedRoomMatch } from '../room-match/use-room-match.ts';

/**
 * Plays the match of this court seat. Undefined until the page mounted, and for a seat that belongs to no court. The list
 * runs on the server, because nobody in a court room may take the host's seat. `options` stays the same object.
 */
export function useCourtMatch(
    seat: TemporaryGameSeat,
    options: Omit<RallarRoomMatch.Options, 'matchId' | 'place'>
): PlayedRoomMatch | undefined {
    const place = useMemo(() =>
        seat.court && {
            roomRef: seat.roomRef,
            sessionId: seat.sessionId,
            matchId: seat.court.matchId,
            rejoin: (signal: AbortSignal) => rejoinTemporaryGame(seat, signal)
        }, [seat]);
    return useRoomMatch(place, options);
}
