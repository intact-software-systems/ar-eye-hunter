import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { readActiveGroupSessionRole } from '@shared/api/group-spectating.ts';
import type { Group, GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import {
    isRallarGameRematch,
    type RallarGameRematch
} from '@shared/rallar-game/rematch.ts';

import { publicDescription } from '../public-description.ts';
import { isCard, type Card } from '../src/card-deck.ts';
import {
    isScore,
    isSeat,
    type Seat
} from '../src/card-seats.ts';
import { dealHearts, passCards, playCard, type HeartsHand } from '../src/hearts/hearts-hand.ts';
import { scope } from '../src/hearts/hearts-view.ts';
import { decodeCardTable, type CardTable } from './card-table.ts';

export const protocol = publicDescription.id + '.v1';

interface Move {
    readonly seat: Seat;
    readonly cards: readonly Card[];
}

export interface Match extends CardTable {
    readonly number: number;
    readonly scores: readonly number[];
    readonly moves: readonly Move[];
    readonly rematch: RallarGameRematch | null;
}

export function applyMove(hand: HeartsHand, move: Move) {
    return move.cards.length === 1 ? playCard(hand, move.seat, move.cards[0]) : passCards(hand, move.seat, move.cards);
}

export function replay(state: Match) {
    let hand = dealHearts(state.order, state.number).right;
    for (const move of state.moves) {
        if (!hand) {
            break;
        }
        hand = applyMove(hand, move).right;
    }
    if (!hand) {
        throw new TypeError('Invalid saved hand');
    }
    return hand;
}

export function decodeMatch(raw: unknown, roomRef: GroupRef): Match {
    const value = decodeCardTable(raw, scope, roomRef);
    if (
        !Number.isSafeInteger(value.number) || !isScore(value.scores) ||
        !Array.isArray(value.results) ||
        !value.results.every((result) =>
            result && result.trust === 'server-validated' && result.protocol === protocol
        ) ||
        !Array.isArray(value.moves) ||
        !value.moves.every((move) =>
            move && isSeat(move.seat) && Array.isArray(move.cards) && move.cards.every(isCard)
        ) ||
        !(value.rematch === null ||
            isRallarGameRematch(value.rematch, 4) && value.rematch.players.length === 4 &&
                value.rematch.completedGameId === value.id)
    ) {
        throw new TypeError('Invalid Hearts match');
    }
    return raw as Match;
}

export function canDeal(snapshot: GroupSnapshot, sessionId: string, now: number) {
    const role = readActiveGroupSessionRole(snapshot, sessionId, now);
    return role === 'owner' || !!snapshot.group.eventRoom?.destination && role !== undefined && role !== 'spectator';
}

export function readHeartsDestination(group: Group, state: Match | null) {
    if (!group.eventRoom) {
        return undefined;
    }
    const destination = group.eventRoom.destination;
    if (
        !destination || destination.activity !== publicDescription.id || !isSameGroupRef(destination.room, group) ||
        (state && destination.matchId !== state.id)
    ) {
        throw new TypeError('This court is no longer assigned to this Hearts match.');
    }
    return destination;
}
