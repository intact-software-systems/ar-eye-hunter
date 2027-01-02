import { useContext, useEffect, useState } from 'react';

import {
    startRejoinAfterSuspension,
    type RejoinAfterSuspension
} from '@shared-web/browser/connection/server-clock/rejoin-after-suspension.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';
import { createRallarRoomMatch, type RallarRoomMatch } from '@shared-web/browser/rooms/move-list/rallar-room-match.ts';
import { isLostConnectionEnd } from '@shared-web/browser/session/is-lost-connection-end.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { GameMessagesContext, type GameMessages } from '../temporary-game/game-messages.ts';

/** This page's place in the room, and the match that the room's list holds. */
export interface RoomMatchPlace {
    readonly roomRef: GroupRef;
    readonly sessionId: string | undefined;
    /** Null where the match follows the room's list, one match after another. */
    readonly matchId: string | null;
    /** Connects and enters the room again after a lost connection. */
    readonly rejoin: (signal: AbortSignal) => Promise<void>;
    /** What the player reads once this page's sign-in ended; null where the page leaves by itself then. */
    readonly seatEnd: ((text: GameMessages) => string) | null;
}

type RoomMatchActions = Pick<RallarRoomMatch, 'start' | 'play' | 'deal' | 'pass' | 'playAgain'>;

export interface RoomMatch extends RoomMatchActions {
    readonly view: RoomMatchView;
    /**
     * Takes the connection back once the page no longer does so by itself: another tab took it, or it gave up. Null also
     * once the sign-in of the seat ended, because nothing takes that back.
     */
    readonly reconnect: (() => void) | null;
    /** What the place says once the sign-in ended, and null until then. */
    readonly seatEnd: string | null;
}

interface OpenedMatch {
    readonly actions: RoomMatchActions;
    readonly wayBack: RejoinAfterSuspension;
}

/**
 * Plays the room's match from its list on the server. A page that was hidden or offline returns to its place by itself.
 * Undefined until the page mounted. `place` and `options` stay the same objects.
 */
export function useRoomMatch(
    place: RoomMatchPlace,
    options: Omit<RallarRoomMatch.Options, 'matchId' | 'place'>
): RoomMatch | undefined {
    const text = useContext(GameMessagesContext);
    const [opened, setOpened] = useState<OpenedMatch>();
    const [view, setView] = useState<RoomMatchView>();
    const [isStranded, setStranded] = useState(false);
    useEffect(() => {
        const match = createRallarRoomMatch(rallar, place.roomRef, {
            ...options,
            place: 'server',
            matchId: place.matchId
        });
        match.onChange(setView);
        setView(match.getView());
        const wayBack = startPlaceReturn(place, setStranded);
        setOpened({
            actions: {
                start: () => match.start(),
                play: (value, facts) => match.play(value, facts),
                deal: (deal) => match.deal(deal),
                pass: (deal, values) => match.pass(deal, values),
                playAgain: () => match.playAgain()
            },
            wayBack
        });
        return () => {
            wayBack.stop();
            match.close();
        };
    }, [place, options]);
    const hasSeat = rallar.session()?.sessionId === place.sessionId;
    return opened && view && {
        view,
        ...opened.actions,
        reconnect: isStranded && hasSeat ? () => opened.wayBack.resume() : null,
        seatEnd: hasSeat ? null : place.seatEnd?.(text) ?? null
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
