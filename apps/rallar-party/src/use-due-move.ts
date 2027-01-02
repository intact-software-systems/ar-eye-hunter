import { useEffect } from 'react';

import type { RoomMatch } from '@shared-react/temporary-game/use-room-match.ts';
import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import { useServerTimePassed } from './use-server-time-passed.ts';

/** A move that a page sends by itself, and sends again until its game no longer asks for it. */
export interface DueMove {
    readonly move: ApiJsonValue;
    /** From when it goes out, by the server's clock. */
    readonly sendsAt: number;
    /** Whether it counts wherever it lands in the list. */
    readonly landsAnywhere: boolean;
}

/** Long enough for the pages of the later seats to see that an earlier one sent the move. */
const endingTurnMs = 1_000;

/**
 * The move that ends the last part of a game for a player who stays away, from `endsFrom` on. Every page has it, and one is
 * enough, so each seat waits for those before it.
 */
export function toEndingMove(move: ApiJsonValue, endsFrom: number, seat: number): DueMove {
    return { move, sendsAt: endsFrom + seat * endingTurnMs, landsAnywhere: false };
}

/**
 * Sends the due move. A move that needs its place goes out again after another one took it, as long as the game still asks
 * for it.
 */
export function useDueMove(
    { view, play, playAnywhere }: Pick<RoomMatch, 'view' | 'play' | 'playAnywhere'>,
    due: DueMove | null
) {
    const isDue = useServerTimePassed(due && due.sendsAt);
    // What the list refuses for another reason it refuses for good.
    const isRefused = view.refusal !== null && view.refusal !== 'number-conflict';
    const canSend = isDue && !isRefused && view.canPlay;
    useEffect(() => {
        if (canSend && due) {
            (due.landsAnywhere ? playAnywhere : play)(due.move);
        }
    }, [canSend, view.moves]);
}

/** The view for the notices of such a page: its player hears of a move only when it is late or refused for good. */
export function toDueMoveNotices(view: RoomMatchView): RoomMatchView {
    return {
        ...view,
        ownMove: view.ownMove === 'sending' ? null : view.ownMove,
        refusal: view.refusal === 'number-conflict' ? null : view.refusal
    };
}
