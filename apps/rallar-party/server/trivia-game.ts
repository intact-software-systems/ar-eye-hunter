import type { TemporaryGame, TemporaryGameProjection, TemporaryGameTurn } from '@shared-server/game/temporary-game.ts';
import type { JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { isApiJsonObject, type ApiJsonObject } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';
import { readActiveGroupSessionRole } from '@shared/api/group-spectating.ts';
import { setRallarGameRematchReady } from '@shared/rallar-game/rematch.ts';
import { Either } from '@shared/resilience/Either.ts';

import {
    capacity,
    letters,
    triviaScope,
    type PublicTriviaView,
    type TriviaView
} from '../trivia.ts';
import { pilotPack } from './pilot-pack.ts';
import { computeTriviaRoster, matchesTriviaAssignment, type TriviaRoster } from './trivia-roster.ts';
import { closeQuestion, decodeTriviaState, names, type TriviaState } from './trivia-state.ts';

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

function toTriviaPublication({ state, snapshot, now }: TemporaryGameTurn<TriviaState>): TemporaryGameProjection | null {
    if (!state || state.result || state.courtOccurrence || snapshot.group.eventRoom || now < state.opens) {
        return null;
    }
    return {
        matchId: state.matchId,
        started: state.started,
        sessionIds: state.players.map((player) => player.sessionId),
        view: toPublicTriviaView(state)
    };
}

function toPublicTriviaView(state: TriviaState): PublicTriviaView {
    const { question, reveal } = pilotPack.questions[state.position - 1];
    const { A, B, C, D } = question.choices;
    return {
        position: state.position,
        question: { prompt: question.prompt, choices: { A, B, C, D } },
        reveal: state.closed ? { correct: reveal.correct, explanation: reveal.explanation } : null
    };
}

function computeTurn(
    turn: TemporaryGameTurn<TriviaState>,
    action: JsonWireValue,
    facts: JsonWireValue
): Either<string, TriviaState> {
    const { state, sessionId, now } = turn;
    const roster = computeTriviaRoster(turn);
    const { participants, host, seats, destination } = roster;
    if (!isApiJsonObject(action) || !seats.includes(sessionId)) {
        return Either.ofLeft('Player required.');
    }
    if (action.kind === 'start' && typeof facts === 'string' && hasExactKeys(action, ['kind'])) {
        return startMatch(turn, roster, facts);
    }
    if (!state || action.matchId !== state.matchId || action.position !== state.position) {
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
                ? 'All six assigned players must join before starting one game.'
                : 'The host needs two to six players and everyone must confirm a rematch.'
        );
    }
    const { now } = turn;
    const roomRef = { ...triviaScope, groupId: turn.snapshot.group.groupId };
    return Either.ofRight({
        matchId: destination?.matchId ?? matchId,
        ...(destination && { courtOccurrence: destination.occurrence }),
        roomRef,
        pack: pilotPack.version,
        position: 1,
        started: now,
        opens: now,
        closes: now + 20000,
        players: seats.map((sessionId, index) => ({
            sessionId,
            alias: names[index],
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

function toTriviaView(turn: TemporaryGameTurn<TriviaState>): TriviaView {
    const { state, sessionId } = turn;
    const { host, seats, participants, destination, canStart } = computeTriviaRoster(turn);
    const lobby = { host, ...(destination && { court: true as const }), roster: seats.map((_, index) => names[index]) };
    if (!state) {
        return { ...lobby, round: null };
    }
    const screen = {
        ...toPublicTriviaView(state),
        opens: state.opens,
        closes: state.closes,
        standings: state.standings
    };
    if (!destination && readActiveGroupSessionRole(turn.snapshot, sessionId, turn.now) === 'spectator') {
        return { host: false, roster: [], round: null, screen };
    }
    const player = state.players.find((row) => row.sessionId === sessionId);
    const participant = participants.find((row) => row.sessionId === sessionId);
    const ready =
        state.rematch?.players.some((row) =>
            row.sessionId === sessionId && row.ready && row.participationKey === participant?.participationKey
        ) ?? false;
    if (!player || !seats.includes(sessionId)) {
        const waiting = { host: false, roster: [], waiting: true, round: null } as const;
        return state.rematch && seats.includes(sessionId)
            ? { ...waiting, invitation: { matchId: state.matchId, position: state.position, ready } }
            : waiting;
    }
    return {
        ...lobby,
        round: {
            ...screen,
            matchId: state.matchId,
            canRematch: !!state.rematch && canStart,
            alias: player.alias,
            ready,
            answer: player.answers[state.position - 1] ?? null,
            final: state.result !== null
        }
    };
}
