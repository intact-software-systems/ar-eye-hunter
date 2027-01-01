import { useEffect, useState } from 'react';

import {
    startRejoinAfterSuspension,
    type RejoinAfterSuspension
} from '@shared-web/browser/connection/server-clock/rejoin-after-suspension.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';
import { createRallarRoomMatch, type RallarRoomMatch } from '@shared-web/browser/rooms/move-list/rallar-room-match.ts';
import { isLostConnectionEnd } from '@shared-web/browser/session/is-lost-connection-end.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

/** This page's place in the room, and the match that the room's list holds. */
export interface RoomMatchPlace {
    readonly roomRef: GroupRef;
    readonly sessionId: string | undefined;
    readonly matchId: string;
    /** Connects and enters the room again after a lost connection. */
    readonly rejoin: (signal: AbortSignal) => Promise<void>;
}

export interface PlayedRoomMatch {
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
 * Plays the room's match from its list on the server. A page that was hidden or offline returns to its place by itself.
 * Undefined until the page mounted, and without a place. `place` and `options` stay the same objects.
 */
export function useRoomMatch(
    place: RoomMatchPlace | undefined,
    options: Omit<RallarRoomMatch.Options, 'matchId' | 'place'>
): PlayedRoomMatch | undefined {
    const [opened, setOpened] = useState<OpenedMatch>();
    const [view, setView] = useState<RoomMatchView>();
    const [isStranded, setStranded] = useState(false);
    useEffect(() => {
        if (!place) {
            return;
        }
        const match = createRallarRoomMatch(rallar, place.roomRef, {
            ...options,
            place: 'server',
            matchId: place.matchId
        });
        match.onChange(setView);
        setView(match.getView());
        const wayBack = startPlaceReturn(place, setStranded);
        setOpened({ match, wayBack });
        return () => {
            wayBack.stop();
            match.close();
        };
    }, [place, options]);
    return opened && view && {
        view,
        play: (value, alertSeats) => opened.match.play(value, alertSeats),
        reconnect: isStranded && rallar.session()?.sessionId === place?.sessionId
            ? () => opened.wayBack.resume()
            : null
    };
}

/** Takes the place again after a lost connection. `setStranded` learns whether the page waits for its player instead. */
function startPlaceReturn(
    { rejoin }: RoomMatchPlace,
    setStranded: (isStranded: boolean) => void
): RejoinAfterSuspension {
    const wayBack = startRejoinAfterSuspension({
        ws: rallar.ws,
        suspended: () => setStranded(false),
        rejoin,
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
