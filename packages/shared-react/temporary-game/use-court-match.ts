import { useEffect, useState } from 'react';

import {
    startRejoinAfterSuspension,
    type RejoinAfterSuspension
} from '@shared-web/browser/connection/server-clock/rejoin-after-suspension.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';
import { createRallarRoomMatch, type RallarRoomMatch } from '@shared-web/browser/rooms/move-list/rallar-room-match.ts';
import { isLostConnectionEnd } from '@shared-web/browser/session/is-lost-connection-end.ts';
import { rejoinTemporaryGame, type TemporaryGameSeat } from '@shared-web/game/temporary-game-seat.ts';

export interface CourtMatch {
    readonly view: RoomMatchView;
    readonly play: RallarRoomMatch['play'];
    /**
     * Takes the connection back once the page no longer does so by itself: another tab took it, or it gave up. Null also
     * once the sign-in of the seat ended, because nothing takes that back.
     */
    readonly reconnect: (() => void) | null;
}

interface OpenedMatch {
    readonly match: RallarRoomMatch;
    readonly wayBack: RejoinAfterSuspension;
}

/**
 * Plays the match of this court seat. A page that was hidden or offline returns to its seat by itself. Undefined until
 * the page mounted, and for a seat that belongs to no court. The list runs on the server, because nobody in a court room
 * may take the host's seat. `options` stays the same object.
 */
export function useCourtMatch(
    seat: TemporaryGameSeat,
    options: Omit<RallarRoomMatch.Options, 'matchId' | 'place'>
): CourtMatch | undefined {
    const [opened, setOpened] = useState<OpenedMatch>();
    const [view, setView] = useState<RoomMatchView>();
    const [isStranded, setStranded] = useState(false);
    useEffect(() => {
        if (!seat.court) {
            return;
        }
        const match = createRallarRoomMatch(rallar, seat.roomRef, {
            ...options,
            place: 'server',
            matchId: seat.court.matchId
        });
        match.onChange(setView);
        setView(match.getView());
        const wayBack = startSeatReturn(seat, setStranded);
        setOpened({ match, wayBack });
        return () => {
            wayBack.stop();
            match.close();
        };
    }, [seat, options]);
    return opened && view && {
        view,
        play: (value) => opened.match.play(value),
        reconnect: isStranded && rallar.session()?.sessionId === seat.sessionId ? () => opened.wayBack.resume() : null
    };
}

/** Takes the seat again after a lost connection. `setStranded` learns whether the page waits for its player instead. */
function startSeatReturn(seat: TemporaryGameSeat, setStranded: (isStranded: boolean) => void): RejoinAfterSuspension {
    const wayBack = startRejoinAfterSuspension({
        ws: rallar.ws,
        suspended: () => setStranded(false),
        rejoin: (signal) => rejoinTemporaryGame(seat, signal),
        failed: () => setStranded(true)
    });
    const stopWatching = rallar.ws.onLifecycle((event) => {
        if (event.kind === 'disconnected' && !isLostConnectionEnd(event)) {
            setStranded(true);
        }
    }, { emitCurrent: false });
    return {
        resume: () => wayBack.resume(),
        stop: () => {
            stopWatching();
            wayBack.stop();
        }
    };
}
