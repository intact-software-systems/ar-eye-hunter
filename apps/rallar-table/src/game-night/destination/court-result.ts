import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import type { Outcome, Seat } from '../../table-match.ts';

interface CourtPlayer {
    readonly player: number;
    readonly side: Seat;
    readonly refusal: RoomMatchView['refusal'];
}

export function isFinalRefusal(refusal: RoomMatchView['refusal']) {
    return refusal !== null && refusal !== 'number-conflict';
}

/** The referee assigns sides independently of the event's move-list order. */
export function nextCourtMove(
    moves: readonly RoomMoveList.Move[],
    { player, side, refusal }: CourtPlayer,
    match: { readonly id: string; readonly result?: Outcome; }
) {
    if (isFinalRefusal(refusal)) {
        return null;
    }
    if (!moves.length) {
        return match.id;
    }
    if (!match.result || moves[0].value !== match.id || moves.slice(1).some(({ seat }) => seat === player)) {
        return null;
    }
    const { winner } = match.result;
    return winner === 'draw' ? 'draw' : winner === side ? 'won' : 'lost';
}

/** Only the public round id and each player's own finish reach the list. */
export function computeCourtRanks(moves: readonly RoomMoveList.Move[]): readonly number[] | null {
    const [opening, first, second] = moves;
    if (!second || typeof opening.value !== 'string' || first.seat === second.seat) {
        return null;
    }
    if (first.value === 'draw' && second.value === 'draw') {
        return [1, 1];
    }
    const [one, two] = first.seat === 1 ? [first, second] : [second, first];
    if (one.value === 'won' && two.value === 'lost') {
        return [1, 2];
    }
    return one.value === 'lost' && two.value === 'won' ? [2, 1] : null;
}
