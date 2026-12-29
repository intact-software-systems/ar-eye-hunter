import type { JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { requireRecord } from '@shared/api/exact-object-decoding.ts';
import { readActiveGroupSessionRole } from '@shared/api/group-spectating.ts';
import type { Group, GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import {
    isRallarGameRematch,
    type RallarGameParticipant,
    type RallarGameRematch
} from '@shared/rallar-game/rematch.ts';

import { publicDescription } from '../public-description.ts';
import { dealHearts, passCards, playCard, type HeartsHand } from '../src/hearts/hearts-hand.ts';
import type { Card, Seat } from '../src/hearts/hearts-rules.ts';
import { isCard, isScore, isSeat, scope } from '../src/hearts/hearts-view.ts';

export const protocol = publicDescription.id + '.v1';

interface Move {
    readonly seat: Seat;
    readonly cards: readonly Card[];
}

export interface Match {
    readonly groupId: string;
    readonly id: string;
    readonly interruptAtEpochMs: number | null;
    readonly started: number;
    readonly roster: readonly RallarGameParticipant[];
    readonly number: number;
    readonly scores: readonly number[];
    readonly order: readonly Card[];
    readonly moves: readonly Move[];
    readonly rematch: RallarGameRematch | null;
    readonly results: readonly JsonWireValue[];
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
    const value = requireRecord(raw, 'Hearts');
    if (
        (value.interruptAtEpochMs !== null && !Number.isSafeInteger(value.interruptAtEpochMs)) ||
        typeof value.groupId !== 'string' || !isSameGroupRef({ ...scope, groupId: value.groupId }, roomRef) ||
        typeof value.id !== 'string' || !Number.isSafeInteger(value.started) || !Number.isSafeInteger(value.number) ||
        !Array.isArray(value.roster) || value.roster.length !== 4 ||
        !value.roster.every((p) => p && typeof p.sessionId === 'string' && typeof p.participationKey === 'string') ||
        !Array.isArray(value.order) || !value.order.every(isCard) || !isScore(value.scores) ||
        new Set(value.roster.map((player) => player.sessionId)).size !== 4 ||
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

export function isOnline(player: RallarGameParticipant, active: readonly RallarGameParticipant[]) {
    return active.some((other) =>
        other.sessionId === player.sessionId && other.participationKey === player.participationKey
    );
}

export function onlineCount(roster: readonly RallarGameParticipant[], active: readonly RallarGameParticipant[]) {
    return new Set(
        roster.filter((player) => isOnline(player, active)).map((player) => player.participationKey)
    ).size;
}

// The room can be removed before another action arrives. Commit its no-winner
// deadline with the deal, then cancel it in the same write as a winning result.
export function interruptionDeadline(snapshot: GroupSnapshot) {
    const deadlines = snapshot.members.flatMap((member) =>
        member.role !== 'spectator' && member.status === 'active' && member.guestLease
            ? [member.guestLease.expiresAtEpochMs]
            : []
    );
    if (snapshot.group.expiresAtEpochMs !== null) {
        deadlines.push(snapshot.group.expiresAtEpochMs);
    }
    return deadlines.length ? Math.min(...deadlines) : null;
}

export function interrupted(state: Match | null, now: number) {
    return state !== null && state.interruptAtEpochMs !== null && now >= state.interruptAtEpochMs;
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
