import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { PrincipalId } from '@shared/api/group-types.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import { resolveRoomMoveListSeat, type RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';

import type { RoomMoveListPlace } from '../room-move-list-place.ts';

/** What the app gives a match. Nothing else here knows the game. */
export interface RoomMatchRules {
    /** The id of the match's list. In an event's court room it is the court's `matchId`. */
    readonly matchId: string;
    /** Names the rules and their version. */
    readonly rulesId: string;
    /**
     * Pure: each seat's rank in seat order, or null while the match goes on. Every page must get the same from the same
     * moves, so it skips a move that the rules do not allow.
     */
    readonly computeRanks: (moves: readonly RoomMoveList.Move[]) => readonly number[] | null;
}

/** A move of this page's player that the list does not show yet. */
export interface OwnRoomMove {
    readonly value: ApiJsonValue;
    /** Kept with the move, because a retry that names other seats is another request. */
    readonly alertSeats: readonly RoomMoveList.Seat['seat'][];
    readonly expectedNumber: number;
    readonly isUnanswered: boolean;
}

/** What a page knows of its match. */
export interface RoomMatchState {
    readonly principalId: PrincipalId | undefined;
    /** How many players the room holds while all of them are present, else null. */
    readonly fullRoomPlayerCount: number | null;
    readonly isSocketOpen: boolean;
    /** Whether the last read of the list succeeded; what was read before stays. */
    readonly isCurrent: boolean;
    /** Why the last read failed, as `RoomMatchView.error`. */
    readonly error: string | null;
    readonly list: RoomMoveList | null;
    readonly moves: readonly RoomMoveList.Move[];
    readonly ownMove: OwnRoomMove | null;
    /** Why the player's last move does not count. */
    readonly refusal: RoomMoveListChange.Refusal | null;
}

export const NO_ROOM_MATCH_STATE: RoomMatchState = {
    principalId: undefined,
    fullRoomPlayerCount: null,
    isSocketOpen: false,
    isCurrent: false,
    error: null,
    list: null,
    moves: [],
    ownMove: null,
    refusal: null
};

/** The state after the list told this page something new. */
export function toRoomMatchState(state: RoomMatchState, update: RoomMoveListPlace.Update): RoomMatchState {
    if (update.status !== 'current') {
        return { ...state, isCurrent: false, error: update.status === 'stale' ? update.error : null };
    }
    const seen = (update.list?.lastNumber ?? 0) - update.moves.length;
    return resolveOwnMove({
        ...state,
        isCurrent: true,
        error: null,
        list: update.list,
        moves: [...state.moves.slice(0, seen), ...update.moves]
    });
}

/** Whether this page hears of new moves. Until then it sends nothing either. */
export function isRoomMatchConnected({ isCurrent, isSocketOpen }: RoomMatchState): boolean {
    return isCurrent && isSocketOpen;
}

export function resolveRoomMatchSeat({ list, principalId }: RoomMatchState): number | null {
    return (list && resolveRoomMoveListSeat(list, principalId)) ?? null;
}

/** Once the list has the number that this page asked for, it tells whether this page's move took it. */
function resolveOwnMove(state: RoomMatchState): RoomMatchState {
    const { ownMove, moves } = state;
    const taken = ownMove && moves[ownMove.expectedNumber - 1];
    if (!taken) {
        return state;
    }
    const isOwn = taken.seat === resolveRoomMatchSeat(state) && jsonEquals(taken.value, ownMove.value);
    return { ...state, ownMove: null, refusal: isOwn ? null : 'number-conflict' };
}
