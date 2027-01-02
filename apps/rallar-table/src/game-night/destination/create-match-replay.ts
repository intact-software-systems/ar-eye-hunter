import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import type { TableDecoder } from '../../online/table-protocol.ts';
import {
    createMatch,
    playTurn,
    resign,
    type Match,
    type TableRules,
    type TurnState
} from '../../table-match.ts';

/** A two-seat game whose moves alone give every page the same position. Seat one plays the first side. */
export interface ReplayGame<P extends TurnState<number>, A extends ApiJsonValue> {
    readonly rules: TableRules<P, A>;
    readonly isAction: TableDecoder<A>;
    /** The one key of the object that holds a turn in the room's move list. */
    readonly turnKey: 'turn' | 'path';
}

export type MatchReplay<P extends TurnState<number>> = (moves: readonly RoomMoveList.Move[]) => Match<P>;

export const resignation: ApiJsonObject = { resign: true };

/**
 * Replays a room's move list by the game's own rules. The list takes any value, so each page skips what the rules do not
 * allow, and all pages get the same match. A longer list continues the match of the list before it, because a whole game
 * of Chess takes about a second to replay and the page asks several times for each move.
 */
export function createMatchReplay<P extends TurnState<number>, A extends ApiJsonValue>(
    game: ReplayGame<P, A>
): MatchReplay<P> {
    const opening = createMatch(game.rules, 'court');
    let replayed: readonly RoomMoveList.Move[] = [];
    let match = opening;
    return (moves) => {
        const isContinued = replayed.length <= moves.length && replayed.every((move, index) => move === moves[index]);
        const pending = isContinued ? moves.slice(replayed.length) : moves;
        match = pending.reduce((current, move) => applyListedMove(game, current, move), isContinued ? match : opening);
        replayed = moves;
        return match;
    };
}

/** Each seat's rank in seat order, or null while the match goes on. */
export function computeMatchRanks({ result }: Match<TurnState<number>>): readonly number[] | null {
    return result ? [0, 1].map((seat) => result.winner === 'draw' || result.winner === seat ? 1 : 2) : null;
}

function applyListedMove<P extends TurnState<number>, A extends ApiJsonValue>(
    { rules, isAction, turnKey }: ReplayGame<P, A>,
    match: Match<P>,
    { seat: seatNumber, value }: RoomMoveList.Move
): Match<P> {
    const seat = seatNumber - 1;
    if (!isApiJsonObject(value)) {
        return match;
    }
    if (hasExactKeys(value, ['resign']) && value.resign === true) {
        return resign(match, seat);
    }
    const action = value[turnKey];
    return hasExactKeys(value, [turnKey]) && isAction(action)
        ? playTurn(rules, match, { id: match.id, revision: match.revision, seat, action })
        : match;
}
