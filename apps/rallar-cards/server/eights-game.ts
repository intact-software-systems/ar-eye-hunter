import type { TemporaryGame, TemporaryGameTurn } from '@shared-server/game/temporary-game.ts';
import type { JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import { hasExactKeys, requireEpoch, requireRecord } from '@shared/api/exact-object-decoding.ts';
import { readActiveGroupSessionRole } from '@shared/api/group-spectating.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { readRallarGameParticipants } from '@shared/rallar-game/read-rallar-game-participants.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { Either } from '@shared/resilience/Either.ts';

import {
    isCard,
    isDeck
} from '../src/card-deck.ts';
import { seats } from '../src/card-seats.ts';
import { computeEightsTurn, dealEights, isEightsMove, type EightsMove } from '../src/eights/eights-rules.ts';
import { eightsScope, type EightsView } from '../src/eights/eights-view.ts';
import {
    computeCardResult,
    decodeCardTable,
    interrupted,
    interruptionDeadline,
    isOnline,
    materializeDeal,
    onlineCount,
    type CardTable
} from './card-table.ts';

interface EightsMatch extends CardTable {
    readonly moves: readonly EightsMove[];
}

const protocol = 'crazy-eights.v1';

export const eightsGame: TemporaryGame<EightsMatch> = {
    binding: { ...eightsScope, namespace: 'rallar-cards', storeName: 'crazy-eights' },
    materialize: materializeDeal,
    decode: decodeMatch,
    compute: computeTurn,
    view: toEightsView
};

function computeTurn(
    turn: TemporaryGameTurn<EightsMatch>,
    action: JsonWireValue,
    facts: JsonWireValue
): Either<string, EightsMatch> {
    const { snapshot, sessionId, state, now } = turn;
    const active = readRallarGameParticipants(snapshot, now);
    const roster = state?.roster ?? active.toSorted((a, b) => a.sessionId.localeCompare(b.sessionId));
    if (
        snapshot.group.eventRoom || interrupted(state, now) || roster.length !== 4 || onlineCount(roster, active) !== 4
    ) {
        return Either.ofLeft('All four players must be present.');
    }
    if (!state) {
        if (
            readActiveGroupSessionRole(snapshot, sessionId, now) !== 'owner' || !isApiJsonObject(action) ||
            action.kind !== 'deal' ||
            !hasExactKeys(action, ['kind']) || !isApiJsonObject(facts) || typeof facts.id !== 'string' ||
            !Array.isArray(facts.order) || !facts.order.every(isCard) || !isDeck(facts.order)
        ) {
            return Either.ofLeft('Wait for the host to deal.');
        }
        return Either.ofRight({
            groupId: snapshot.group.groupId,
            id: facts.id,
            started: now,
            roster,
            interruptAtEpochMs: interruptionDeadline(snapshot),
            order: facts.order,
            moves: [],
            results: []
        });
    }
    const hand = replay(state);
    if (roster[hand.turn].sessionId !== sessionId || !isEightsMove(action)) {
        return Either.ofLeft('Choose a valid move on your turn.');
    }
    return computeEightsTurn(hand, action).mapRight(({ scores }) => {
        const updated = { ...state, moves: [...state.moves, action] };
        if (!scores) {
            return updated;
        }
        const result = computeEightsResult(state, scores, now);
        return { ...updated, interruptAtEpochMs: null, results: [result] };
    });
}

function replay(state: EightsMatch) {
    let hand = dealEights(state.order);
    for (const move of state.moves) {
        const next = computeEightsTurn(hand, move);
        if (!next.right) {
            throw new TypeError('Invalid saved move');
        }
        hand = next.right;
    }
    const { scores } = hand;
    if (state.results.length !== (scores ? 1 : 0)) {
        throw new TypeError('Invalid saved outcome');
    }
    if (scores) {
        const result = requireRecord(state.results[0], 'Crazy Eights result');
        const { finishedAtEpochMs } = result;
        requireEpoch(finishedAtEpochMs, 'Crazy Eights finish');
        if (
            state.interruptAtEpochMs !== null || finishedAtEpochMs < state.started ||
            !jsonEquals(result, computeEightsResult(state, scores, finishedAtEpochMs))
        ) {
            throw new TypeError('Saved result differs from the completed hand');
        }
    }
    return hand;
}

function computeEightsResult(state: EightsMatch, points: readonly number[], now: number) {
    return computeCardResult({ state, now, scope: eightsScope, protocol, points, hands: 1 });
}

function decodeMatch(raw: unknown, room: GroupRef): EightsMatch {
    const value = decodeCardTable(raw, eightsScope, room);
    if (
        !hasExactKeys(value, [
            'groupId',
            'id',
            'started',
            'interruptAtEpochMs',
            'roster',
            'order',
            'moves',
            'results'
        ]) ||
        !Array.isArray(value.moves) || !value.moves.every(isEightsMove) ||
        !Array.isArray(value.results)
    ) {
        throw new TypeError('Invalid Crazy Eights match');
    }
    const state = raw as EightsMatch;
    replay(state);
    return state;
}

function toEightsView({ snapshot, state, sessionId, now }: TemporaryGameTurn<EightsMatch>): EightsView {
    const active = readRallarGameParticipants(snapshot, now);
    const online = onlineCount(state?.roster ?? active, active);
    if (!state || interrupted(state, now)) {
        return {
            online,
            interrupted: !!state,
            canDeal: !state && readActiveGroupSessionRole(snapshot, sessionId, now) === 'owner',
            seat: null,
            table: null,
            hand: null
        };
    }
    const seat =
        seats.find((index) => state.roster[index].sessionId === sessionId && isOnline(state.roster[index], active)) ??
            null;
    const { hands, top, suit, turn, stock, scores } = replay(state);
    return {
        online,
        interrupted: false,
        canDeal: false,
        seat,
        hand: seat === null || scores ? null : hands[seat],
        table: { top, suit, turn, stock: stock.length, counts: hands.map((cards) => cards.length), scores }
    };
}
