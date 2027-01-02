import { useEffect } from 'react';

import type { RoomMatch } from '@shared-react/temporary-game/use-room-match.ts';
import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';

import { computeDueBeaconMove } from './compute-due-beacon-move.ts';
import type { BeaconRaceReplay } from './replay-beacon-race.ts';
import { useServerTimePassed } from './use-server-time-passed.ts';

/** Whether this page's player can add a move now. */
export function canAddBeaconMove({ status, isConnected, seat, ownMove }: RoomMatchView): boolean {
    return status === 'playing' && isConnected && seat !== null && ownMove === null;
}

/** Sends this seat's score of the heat, and the end of the last heat, again until the race shows it. */
export function useDueBeaconMove(
    { view, play }: Pick<RoomMatch, 'view' | 'play'>,
    race: BeaconRaceReplay,
    count: number
) {
    const due = view.seat === null ? null : computeDueBeaconMove(race, view.seat, count);
    const isDue = useServerTimePassed(due && due.sendsAt);
    // After another move came first the same move still counts. What the list refuses for another reason it refuses for good.
    const isRefused = view.refusal !== null && view.refusal !== 'number-conflict';
    const canSend = isDue && !isRefused && canAddBeaconMove(view);
    useEffect(() => {
        if (canSend && due) {
            play(due.move);
        }
    }, [canSend, view.moves]);
}
