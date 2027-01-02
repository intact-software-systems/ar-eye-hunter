import type { TemporaryGame, TemporaryGameTurn } from '@shared-server/game/temporary-game.ts';
import type { JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { isApiJsonObject, type ApiJsonObject } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';
import { setRallarGameRematchReady } from '@shared/rallar-game/rematch.ts';
import { Either } from '@shared/resilience/Either.ts';

import { triviaPack } from '../src/trivia-pack.ts';
import { capacity, letters, minimumPlayers, playerNames, triviaScope } from '../trivia.ts';
import { toTriviaPublication, toTriviaView } from './trivia-projection.ts';
import { computeTriviaRoster, matchesTriviaAssignment, type TriviaRoster } from './trivia-roster.ts';
import { closeQuestion, decodeTriviaState, type TriviaState } from './trivia-state.ts';

export const triviaGame: TemporaryGame<TriviaState> = {
    binding: { ...triviaScope, namespace: 'rallar-party', storeName: 'trivia' },
    clock: {
        deadline: (state) =>
            state.closed
                ? null
                : {
                    groupId: state.roomRef.groupId,
                    occurrence: state.courtOccurrence
                        ? JSON.stringify([state.courtOccurrence, state.matchId, state.position])
                        : state.matchId + '-' + state.position,
                    due: state.closes
                },
        close: (state, snapshot) => matchesTriviaAssignment(snapshot.group, state) ? closeQuestion(state) : null
    },
    decode: decodeTriviaState,
    materialize: (action) => isApiJsonObject(action) && action.kind === 'start' ? crypto.randomUUID() : null,
    acceptConcurrent: (action) => isApiJsonObject(action) && (action.kind === 'answer' || action.kind === 'ready'),
    compute: computeTurn,
    view: toTriviaView,
    publication: toTriviaPublication
};

function computeTurn(
    turn: TemporaryGameTurn<TriviaState>,
    action: JsonWireValue,
    facts: JsonWireValue
): Either<string, TriviaState> {
    const { state, sessionId, now } = turn;
    const roster = computeTriviaRoster(turn);
    const { participants, host, lobby, seats, destination } = roster;
    if (!isApiJsonObject(action) || !seats.includes(sessionId)) {
        return Either.ofLeft('Player required.');
    }
    if (action.kind === 'start' && typeof facts === 'string' && hasExactKeys(action, ['kind'])) {
        return startMatch(turn, roster, facts);
    }
    if (!state || lobby || action.matchId !== state.matchId || action.position !== state.position) {
        return Either.ofLeft('This question has ended.');
    }
    if (action.kind === 'ready' && state.rematch && hasExactKeys(action, ['kind', 'matchId', 'position'])) {
        const participant = participants.find((row) => row.sessionId === sessionId);
        if (!participant) {
            return Either.ofLeft('No active seat.');
        }
        const assignment = { ...participant, completedGameId: state.matchId, settingsKey: state.pack, ready: true };
        const result = setRallarGameRematchReady({ preparation: state.rematch, assignment, participants, capacity });
        return result.fold((error) => Either.ofLeft(error.message), (rematch) => Either.ofRight({ ...state, rematch }));
    }
    if (
        action.kind === 'advance' && state.closed && !state.result && (host || destination) &&
        hasExactKeys(action, ['kind', 'matchId', 'position'])
    ) {
        return Either.ofRight({
            ...state,
            position: state.position + 1,
            closed: false,
            opens: now,
            closes: now + 20000,
            standings: []
        });
    }
    return answerQuestion(state, turn, action);
}

function answerQuestion(
    state: TriviaState,
    { sessionId, now }: TemporaryGameTurn<TriviaState>,
    action: ApiJsonObject
): Either<string, TriviaState> {
    if (action.kind !== 'answer' || !hasExactKeys(action, ['kind', 'matchId', 'position', 'letter'])) {
        return Either.ofLeft('This action is unavailable.');
    }
    const letter = letters.find((choice) => choice === action.letter);
    const player = state.players.find((row) => row.sessionId === sessionId);
    if (
        !player || !letter || player.answers.length === state.position || state.closed || now < state.opens ||
        now >= state.closes
    ) {
        return Either.ofLeft('Answer unavailable or already recorded.');
    }
    const players = state.players.map((row) => row !== player ? row : { ...row, answers: [...row.answers, letter] });
    return Either.ofRight({ ...state, players });
}

function startMatch(
    turn: TemporaryGameTurn<TriviaState>,
    roster: TriviaRoster,
    matchId: string
): Either<string, TriviaState> {
    const { seats, destination } = roster;
    if (!roster.canStart) {
        return Either.ofLeft(
            destination
                ? turn.state
                    ? 'This quiz has already started.'
                    : 'At least ' + minimumPlayers + ' players must be here before the quiz can start.'
                : 'A game needs two to six players, and everyone must confirm a rematch.'
        );
    }
    const { now } = turn;
    const roomRef = { ...triviaScope, groupId: turn.snapshot.group.groupId };
    return Either.ofRight({
        matchId: destination?.matchId ?? matchId,
        ...(destination && { courtOccurrence: destination.occurrence }),
        roomRef,
        pack: triviaPack.version,
        position: 1,
        started: now,
        opens: now,
        closes: now + 20000,
        players: seats.map((sessionId, index) => ({
            sessionId,
            alias: playerNames[index],
            answers: [],
            ...(destination &&
                {
                    principalId: turn.snapshot.activeSessions.find((session) =>
                        session.sessionId === sessionId
                    )!.principalId
                })
        })),
        closed: false,
        result: null,
        rematch: null,
        standings: []
    });
}
