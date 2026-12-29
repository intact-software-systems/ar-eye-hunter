import { randomInt, randomUUID } from 'node:crypto';

import { createRallarServerValidatedMatchResult } from '@shared-server/game/match-result.ts';
import type { TemporaryGame, TemporaryGameTurn } from '@shared-server/game/temporary-game.ts';
import { encodeJsonWireValue, type JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import { readActiveGroupSessionRole } from '@shared/api/group-spectating.ts';
import { readRallarGameParticipants } from '@shared/rallar-game/read-rallar-game-participants.ts';
import {
    createRallarGameRematch,
    evaluateRallarGameRematchStart,
    setRallarGameRematchReady,
    type RallarGameParticipant
} from '@shared/rallar-game/rematch.ts';
import { deriveRallarMatchStandings } from '@shared/rallar-match/standings.ts';
import { Either } from '@shared/resilience/Either.ts';

import {
    computeHeartsOrder,
    toPrivateHand,
    type HeartsHand
} from '../src/hearts/hearts-hand.ts';
import { seats } from '../src/hearts/hearts-rules.ts';
import { computeScores } from '../src/hearts/hearts-scores.ts';
import { isCard, scope, type HeartsView } from '../src/hearts/hearts-view.ts';

import { applyMove, decodeMatch, interrupted, interruptionDeadline, replay, type Match } from './hearts-match.ts';

const protocol = 'hearts.v1';
const zeros = [0, 0, 0, 0];

export const heartsGame: TemporaryGame<Match> = {
    binding: { ...scope, namespace: 'rallar-cards', storeName: 'hearts' },
    materialize: (action) =>
        isApiJsonObject(action) && action.kind === 'deal'
            ? { id: randomUUID(), order: computeHeartsOrder(() => randomInt(2 ** 32) / 2 ** 32) }
            : null,
    decode: decodeMatch,
    compute: computeTurn,
    view: toView,
    acceptConcurrent: (action) => isApiJsonObject(action) && (action.kind === 'pass' || action.kind === 'vote')
};

function computeTurn(
    turn: TemporaryGameTurn<Match>,
    action: JsonWireValue,
    facts: JsonWireValue
): Either<string, Match> {
    const { snapshot, sessionId, state, now } = turn;
    const active = readRallarGameParticipants(snapshot, now);
    const roster = state?.roster ?? active.toSorted((a, b) => a.sessionId.localeCompare(b.sessionId));
    if (
        interrupted(state, now) || !isApiJsonObject(action) || action.match !== (state?.id ?? '') ||
        action.number !== (state?.number ?? 0)
    ) {
        return Either.ofLeft('That hand has ended.');
    }
    const seat = seats.find((index) => roster[index]?.sessionId === sessionId);
    if (seat === undefined || onlineCount(roster, active) !== 4) {
        return Either.ofLeft('All four players must be present.');
    }
    if (action.kind === 'deal') {
        return dealNext(turn, roster, facts);
    }
    if (!state) {
        return Either.ofLeft('Wait for a deal.');
    }
    if (action.kind === 'vote' && state.rematch) {
        const vote = setRallarGameRematchReady({
            preparation: state.rematch,
            participants: active,
            capacity: 4,
            assignment: {
                completedGameId: state.id,
                settingsKey: protocol,
                ready: true,
                sessionId,
                participationKey: roster[seat].participationKey
            }
        });
        return vote.right ? Either.ofRight({ ...state, rematch: vote.right }) : Either.ofLeft('Cannot confirm.');
    }
    if (
        !Array.isArray(action.cards) || !action.cards.every(isCard) ||
        !(action.kind === 'play' && action.cards.length === 1 || action.kind === 'pass' && action.cards.length === 3)
    ) {
        return Either.ofLeft('Invalid selection.');
    }
    const move = { seat, cards: action.cards };
    const next = applyMove(replay(state), move);
    if (!next.right) {
        return Either.ofLeft(next.left!);
    }
    const updated = { ...state, moves: [...state.moves, move] };
    return Either.ofRight(next.right.table.tricksPlayed === 13 ? finishHand(turn, updated, next.right) : updated);
}

function onlineCount(roster: readonly RallarGameParticipant[], active: readonly RallarGameParticipant[]) {
    return new Set(
        roster.filter((player) =>
            active.some((other) =>
                other.sessionId === player.sessionId && other.participationKey === player.participationKey
            )
        ).map((player) => player.participationKey)
    ).size;
}

function dealNext(
    turn: TemporaryGameTurn<Match>,
    roster: readonly RallarGameParticipant[],
    facts: JsonWireValue
): Either<string, Match> {
    const { state, snapshot, sessionId, now } = turn;
    if (readActiveGroupSessionRole(snapshot, sessionId, now) !== 'owner') {
        return Either.ofLeft('Only the host can deal.');
    }
    if (
        !isApiJsonObject(facts) || typeof facts.id !== 'string' || !Array.isArray(facts.order) ||
        !facts.order.every(isCard)
    ) {
        throw new TypeError('Missing deal');
    }
    const order = facts.order;
    if (state) {
        const { table } = replay(state);
        if (table.tricksPlayed !== 13) {
            return Either.ofLeft('Complete the current hand first.');
        }
        if (!state.rematch) {
            return Either.ofRight({
                ...state,
                order,
                scores: computeScores(table.penalties, state.scores).total,
                moves: [],
                number: state.number + 1
            });
        }
        if (
            evaluateRallarGameRematchStart(state.rematch, {
                completedGameId: state.id,
                settingsKey: protocol,
                actorSessionId: sessionId,
                leaderSessionId: sessionId,
                participants: roster
            }).right?.length !== 4
        ) {
            return Either.ofLeft('Waiting for everyone to agree.');
        }
    }
    return Either.ofRight({
        groupId: snapshot.group.groupId,
        id: facts.id,
        started: now,
        interruptAtEpochMs: interruptionDeadline(snapshot),
        roster,
        order,
        scores: zeros,
        moves: [],
        number: 1,
        rematch: null,
        results: state?.results ?? []
    });
}

function finishHand(turn: TemporaryGameTurn<Match>, state: Match, hand: HeartsHand): Match {
    const scores = computeScores(hand.table.penalties, state.scores);
    if (scores.winner === undefined) {
        return state;
    }
    const rows = state.roster.map(({ sessionId }, seat) => ({
        participantId: sessionId,
        principalId: turn.snapshot.activeSessions.find((session) => session.sessionId === sessionId)!.principalId,
        sessionIds: [sessionId],
        metrics: { points: scores.total[seat] }
    }));
    const result = createRallarServerValidatedMatchResult({
        roomRef: { ...scope, groupId: turn.snapshot.group.groupId },
        protocol,
        matchId: state.id,
        resultId: state.id,
        authority: { kind: 'server', id: 'rallar-cards', epoch: 1 },
        startedAtEpochMs: state.started,
        finishedAtEpochMs: turn.now,
        standings: deriveRallarMatchStandings({ rows, compare: (a, b) => a.metrics.points - b.metrics.points }),
        summary: { hands: state.number }
    });
    const rematch = createRallarGameRematch({
        completedGameId: state.id,
        settingsKey: protocol,
        participantSessionIds: rows.map((row) => row.participantId),
        capacity: 4
    });
    if (!rematch.right) {
        throw new TypeError('Invalid rematch');
    }
    return {
        ...state,
        interruptAtEpochMs: null,
        results: [...state.results, encodeJsonWireValue(result)],
        rematch: rematch.right
    };
}

function toView(turn: TemporaryGameTurn<Match>): HeartsView {
    const { state, snapshot, sessionId, now } = turn;
    const active = readRallarGameParticipants(snapshot, now);
    const online = onlineCount(state?.roster ?? active, active);
    const owner = readActiveGroupSessionRole(snapshot, sessionId, now) === 'owner';
    if (!state || interrupted(state, now)) {
        return {
            interrupted: state !== null,
            online,
            owner,
            seat: null,
            match: '',
            number: 0,
            table: null,
            hand: null,
            scores: zeros,
            winner: null,
            ready: 0,
            voted: false
        };
    }
    const seat = seats.find((index) =>
        state.roster[index].sessionId === sessionId &&
        active.some((player) =>
            player.sessionId === sessionId && player.participationKey === state.roster[index].participationKey
        )
    ) ?? null;
    const current = replay(state);
    const { table } = current;
    const scored = table.tricksPlayed === 13 ? computeScores(table.penalties, state.scores) : undefined;
    const ready = state.rematch?.players.filter((player) => player.ready) ?? [];
    return {
        interrupted: false,
        online,
        owner,
        seat,
        match: seat === null ? '' : state.id,
        number: state.number,
        table: scored ? { ...table, penalties: scored.hand } : table,
        hand: seat === null ? null : toPrivateHand(current, seat),
        scores: scored?.total ?? state.scores,
        winner: scored?.winner ?? null,
        ready: ready.length,
        voted: ready.some((player) => player.sessionId === sessionId)
    };
}
