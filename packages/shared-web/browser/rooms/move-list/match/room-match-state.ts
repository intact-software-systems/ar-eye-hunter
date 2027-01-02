import type { PrincipalId } from '@shared/api/group-types.ts';
import type { RoomMoveRequest } from '@shared/api/room-move-lists/compute-requested-room-move.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import type { RoomShare } from '@shared/api/room-move-lists/room-shares.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';

import { isSameRoomMoveList } from '../is-same-room-move-list.ts';
import type { RoomMoveListPlace } from '../room-move-list-place.ts';

/** What a list fixes when it opens. Every page reads the same, whatever was played since. */
export type StartedRoomMatch = Pick<RoomMoveList, 'listId' | 'openedAtEpochMs' | 'seats'>;

/** The id of the first list in a room that plays one match after another. */
const FIRST_LIST_ID = 'match-first';

/** What the app gives a match. Nothing else here knows the game. */
export interface RoomMatchRules {
    /**
     * With it a room's first match never opens by itself: a player starts it while at least this many players are
     * present. The next match after `playAgain` opens once as many are. In an event's court room the court's own minimum
     * counts too. Without it every match opens once the room is full.
     */
    readonly minimumPlayers?: number;
    /**
     * The id of the match's list. In an event's court room it is the court's `matchId`. Null in a room that plays one
     * match after another: the match then follows the room's list.
     */
    readonly matchId: string | null;
    /** Names the rules and their version. */
    readonly rulesId: string;
    /**
     * Pure: the rank of each of the list's seats in their order, or null while the match goes on. Every page must get
     * the same from the same moves, so it skips a move that the rules do not allow. A timed game takes its start from
     * the list.
     */
    readonly computeRanks: (
        moves: readonly RoomMoveList.Move[],
        list: StartedRoomMatch
    ) => readonly number[] | null;
    /**
     * Pure: the number of the deal in play, whose share this player's page reads, or null while there is none. Absent
     * in a game that deals nothing.
     */
    readonly findDeal?: (moves: readonly RoomMoveList.Move[]) => number | null;
}

/** A change of this page's player that the list does not show yet. */
export interface OwnRoomChange {
    readonly request: RoomMoveRequest;
    readonly isUnanswered: boolean;
}

/** A deal of one list, and the number of the last entry that changed this seat's share of it. */
export interface RoomShareVersion {
    readonly listId: string;
    readonly openedAtEpochMs: number;
    readonly deal: number;
    readonly changedBy: number;
}

/** What a page knows of its match. */
export interface RoomMatchState {
    readonly principalId: PrincipalId | undefined;
    /** Whether this page's session is one of the room's present players, and no spectator. Only then may it open a list. */
    readonly isPresentPlayer: boolean;
    /** The room's present players, as far as this page knows. */
    readonly presentPlayerIds: readonly PrincipalId[];
    /** How many players the room seats; zero until the page knows its room. */
    readonly capacity: number;
    /** Whether every seat of the room has a present player. */
    readonly isFull: boolean;
    /** Whether enough players are present for the match to open: the minimum, or without one every seat's. */
    readonly hasEnoughPlayers: boolean;
    /** This page's player started the match, and the list does not show it yet. It ends once `mayStartRoomMatch` is false. */
    readonly isStarting: boolean;
    readonly isSocketOpen: boolean;
    /** Whether the last read of the list succeeded; what was read before stays. */
    readonly isCurrent: boolean;
    /** Whether a read of the list ever succeeded. */
    readonly hasRead: boolean;
    /** Why the last read failed, in words for the player. */
    readonly error: string | null;
    readonly list: RoomMoveList | null;
    readonly moves: readonly RoomMoveList.Move[];
    readonly ownChange: OwnRoomChange | null;
    /** Why the player's last change or start does not count. */
    readonly refusal: RoomMoveListChange.Refusal | null;
    /** The last share this page read, which can belong to an earlier deal. */
    readonly held: { readonly share: RoomShare; readonly version: RoomShareVersion; } | null;
    /**
     * The list that the player asked for with `playAgain`, until the room has another list or the present match
     * goes on again. Unlike a start it is a wish for whoever comes, so it waits for players and for this page's return.
     */
    readonly nextListId: string | null;
}

export const NO_ROOM_MATCH_STATE: RoomMatchState = {
    principalId: undefined,
    isPresentPlayer: false,
    presentPlayerIds: [],
    capacity: 0,
    isFull: false,
    hasEnoughPlayers: false,
    isStarting: false,
    isSocketOpen: false,
    isCurrent: false,
    hasRead: false,
    error: null,
    list: null,
    moves: [],
    ownChange: null,
    refusal: null,
    held: null,
    nextListId: null
};

/** The state after the list told this page something new. */
export function toRoomMatchState(state: RoomMatchState, update: RoomMoveListPlace.Update): RoomMatchState {
    if (update.status !== 'current') {
        return { ...state, isCurrent: false, error: update.status === 'stale' ? update.error : null };
    }
    const { list, moves } = update;
    const current = { ...state, isCurrent: true, hasRead: true, error: null, list };
    const isSameList = list && state.list ? isSameRoomMoveList(list, state.list) : list === state.list;
    if (!isSameList) {
        return { ...current, moves, isStarting: false, ownChange: null, refusal: null, nextListId: null };
    }
    const seen = (list?.lastNumber ?? 0) - moves.length;
    return resolveOwnChange({ ...current, moves: [...state.moves.slice(0, seen), ...moves] });
}

/** Whether this page hears of new moves. Until then it sends nothing either. */
export function isRoomMatchConnected({ isCurrent, isSocketOpen }: RoomMatchState): boolean {
    return isCurrent && isSocketOpen;
}

/** Whether the match's list is due: a player started it, or there are enough players for one that waits for no start. */
export function isRoomMatchOpening(
    { isStarting, hasEnoughPlayers, nextListId }: RoomMatchState,
    { minimumPlayers }: RoomMatchRules
): boolean {
    return isStarting || hasEnoughPlayers && (minimumPlayers === undefined || nextListId !== null);
}

export function resolveRoomMatchSeat({ list, principalId }: RoomMatchState): number | null {
    return list?.seats.find((seat) => seat.principalId === principalId)?.seat ?? null;
}

/** The id of the list that this page plays or wants opened. */
export function resolveRoomMatchListId({ list, nextListId }: RoomMatchState, { matchId }: RoomMatchRules): string {
    return matchId ?? nextListId ?? list?.listId ?? FIRST_LIST_ID;
}

/** Every page gets the same id for the list after this one, so two players who ask for it open one list. */
export function toNextRoomMatchListId({ openedAtEpochMs }: RoomMoveList): string {
    return `match-after-${openedAtEpochMs}`;
}

/**
 * The share that belongs to the moves shown now; null for a page without a seat and while no deal is in play. The last
 * seat's pass changes it, and so does each take of this seat, also from another page and when the rules ignore the move.
 */
export function resolveRoomShareVersion(
    state: RoomMatchState,
    { findDeal }: RoomMatchRules
): RoomShareVersion | null {
    const { list, moves } = state;
    const deal = findDeal?.(moves) ?? null;
    const seat = resolveRoomMatchSeat(state);
    if (list === null || deal === null || seat === null) {
        return null;
    }
    const passes = moves.filter(({ passed }) => passed?.deal === deal);
    const lastPass = passes.length === list.seats.length ? passes.at(-1)!.number : deal;
    const lastTake = moves.findLast((move) => move.seat === seat && move.take?.deal === deal)?.number ?? deal;
    return {
        listId: list.listId,
        openedAtEpochMs: list.openedAtEpochMs,
        deal,
        changedBy: Math.max(lastPass, lastTake)
    };
}

/** The version of the share that this page lacks and can read now. */
export function resolveDueShare(state: RoomMatchState, rules: RoomMatchRules): RoomShareVersion | null {
    const version = resolveRoomShareVersion(state, rules);
    return isRoomMatchConnected(state) && !jsonEquals(version, state.held?.version) ? version : null;
}

/** Once the list answers what became of this page's change, the page waits for it no longer. */
function resolveOwnChange(state: RoomMatchState): RoomMatchState {
    const request = state.ownChange?.request;
    if (request === undefined) {
        return state;
    }
    const seat = resolveRoomMatchSeat(state);
    if (request.action === 'pass') {
        const isPassed = state.moves.some((move) => move.seat === seat && move.passed?.deal === request.deal);
        return isPassed ? { ...state, ownChange: null } : state;
    }
    const taken = state.moves[request.expectedNumber - 1];
    if (taken === undefined) {
        return state;
    }
    const isOwn = request.action === 'append' && taken.seat === seat && jsonEquals(taken.value, request.value) &&
        jsonEquals(taken.proof, request.proof) && jsonEquals(taken.take, request.take) &&
        jsonEquals(taken.roll, request.roll);
    // Whoever deals first deals for everyone, so a player whose deal came second has lost nothing.
    return { ...state, ownChange: null, refusal: isOwn || request.action === 'deal' ? null : 'number-conflict' };
}
