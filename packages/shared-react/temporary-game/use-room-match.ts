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
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';

type RoomMatchActions = Pick<RallarRoomMatch, 'start' | 'play' | 'deal' | 'pass' | 'playAgain'>;

export interface RoomMatch extends RoomMatchActions {
    readonly view: RoomMatchView;
    /**
     * Takes the connection back once the page no longer does so by itself: another tab took it, or it gave up. Null also
     * once the seat ended.
     */
    readonly reconnect: (() => void) | null;
    /** What the player reads once the seat ended, because nothing takes it back; null until then. */
    readonly seatEnd: string | null;
}

interface OpenedMatch {
    readonly actions: RoomMatchActions;
    readonly wayBack: RejoinAfterSuspension;
}

/**
 * Plays the match of this court seat, or one match after another in a private room. A page that was hidden or offline
 * returns to its seat by itself. Undefined until the page mounted. The list runs on the server, because nobody in a court
 * room may take the host's seat. `options` stays the same object.
 */
export function useRoomMatch(
    seat: TemporaryGameSeat,
    options: Omit<RallarRoomMatch.Options, 'matchId' | 'place'>
): RoomMatch | undefined {
    const [opened, setOpened] = useState<OpenedMatch>();
    const [view, setView] = useState<RoomMatchView>();
    const [isStranded, setStranded] = useState(false);
    useEffect(() => {
        const match = createRallarRoomMatch(rallar, seat.roomRef, {
            ...options,
            place: 'server',
            matchId: seat.court?.matchId ?? null
        });
        match.onChange(setView);
        setView(match.getView());
        const wayBack = startSeatReturn(seat, setStranded);
        setOpened({
            actions: {
                start: () => match.start(),
                play: (value, proof) => match.play(value, proof),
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
    }, [seat, options]);
    const hasSeat = rallar.session()?.sessionId === seat.sessionId;
    return opened && view && {
        view,
        ...opened.actions,
        reconnect: isStranded && hasSeat ? () => opened.wayBack.resume() : null,
        seatEnd: hasSeat ? null : toSeatEnd(seat)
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
