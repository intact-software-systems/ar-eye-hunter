import type { TemporaryGame, TemporaryGameTurn } from '@shared-server/game/temporary-game.ts';
import type { JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';
import { readActiveGroupSessionRole } from '@shared/api/group-spectating.ts';
import { readRallarGameParticipants } from '@shared/rallar-game/read-rallar-game-participants.ts';
import { evaluateRallarGameRematchStart, setRallarGameRematchReady } from '@shared/rallar-game/rematch.ts';
import { Either } from '@shared/resilience/Either.ts';

import {
    capacity,
    letters,
    triviaScope,
    type PublicTriviaView,
    type TriviaView
} from '../trivia.ts';
import { pilotPack } from './pilot-pack.ts';
import { closeQuestion, decodeTriviaState, names, type TriviaState } from './trivia-state.ts';

export const triviaGame: TemporaryGame<TriviaState> = {
    binding: { ...triviaScope, namespace: 'rallar-party', storeName: 'trivia' },
    clock: {
        deadline: (state) =>
            state.closed
                ? null
                : {
                    groupId: state.roomRef.groupId,
                    occurrence: state.matchId + '-' + state.position,
                    due: state.closes
                },
        close: closeQuestion
    },
    decode: decodeTriviaState,
    materialize: (action) => isApiJsonObject(action) && action.kind === 'start' ? crypto.randomUUID() : null,
    acceptConcurrent: (action) => isApiJsonObject(action) && (action.kind === 'answer' || action.kind === 'ready'),
    compute: computeTurn,
    view: toTriviaView,
    publication: toTriviaPublication
};

function toTriviaPublication({ state, snapshot, now }: TemporaryGameTurn<TriviaState>) {
    if (!state || state.result || state.rematch || snapshot.group.eventRoom || now < state.opens) {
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

function roster(turn: TemporaryGameTurn<TriviaState>) {
    const participants = readRallarGameParticipants(turn.snapshot, turn.now);
    const players = new Map<string, string>();
    for (const player of participants) {
        const session = turn.snapshot.activeSessions.find((row) => row.sessionId === player.sessionId);
        if (session && !players.has(session.principalId)) {
            players.set(session.principalId, session.sessionId);
        }
    }
    const host = players.get(turn.snapshot.group.ownerPrincipalId);
    const seats = [...players.values()].sort();
    return { participants, host, seats };
}

function computeTurn(
    turn: TemporaryGameTurn<TriviaState>,
    action: JsonWireValue,
    facts: JsonWireValue
): Either<string, TriviaState> {
    const { state, sessionId, now } = turn;
    const { participants, host, seats } = roster(turn);
    if (!isApiJsonObject(action) || !seats.includes(sessionId)) {
        return Either.ofLeft('Player required.');
    }
    if (action.kind === 'start' && typeof facts === 'string' && hasExactKeys(action, ['kind'])) {
        return startMatch(turn, facts);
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
        action.kind === 'advance' && state.closed && !state.result && sessionId === host &&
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

function canStart(turn: TemporaryGameTurn<TriviaState>) {
    const { state, sessionId } = turn;
    const { participants, host, seats } = roster(turn);
    if (sessionId !== host || seats.length < 2 || seats.length > capacity || state && !state.rematch) {
        return false;
    }
    if (state?.rematch) {
        const eligible = evaluateRallarGameRematchStart(state.rematch, {
            completedGameId: state.matchId,
            settingsKey: pilotPack.version,
            actorSessionId: sessionId,
            leaderSessionId: host,
            participants
        });
        if (!eligible.right || seats.some((seat) => !eligible.right?.includes(seat))) {
            return false;
        }
    }
    return true;
}

function startMatch(turn: TemporaryGameTurn<TriviaState>, matchId: string): Either<string, TriviaState> {
    if (!canStart(turn)) {
        return Either.ofLeft('The host needs two to six players and everyone must confirm a rematch.');
    }
    const { now } = turn;
    const { seats } = roster(turn);
    const roomRef = { ...triviaScope, groupId: turn.snapshot.group.groupId };
    return Either.ofRight({
        matchId,
        roomRef,
        pack: pilotPack.version,
        position: 1,
        started: now,
        opens: now,
        closes: now + 20000,
        players: seats.map((sessionId, index) => ({ sessionId, alias: names[index], answers: [] })),
        closed: false,
        result: null,
        rematch: null,
        standings: []
    });
}

function toTriviaView(turn: TemporaryGameTurn<TriviaState>): TriviaView {
    const { state, sessionId } = turn;
    const { host, seats, participants } = roster(turn);
    const lobby = { host: host === sessionId, roster: seats.map((_, index) => names[index]) };
    if (!state) {
        return { ...lobby, round: null };
    }
    const screen = {
        ...toPublicTriviaView(state),
        opens: state.opens,
        closes: state.closes,
        standings: state.standings
    };
    if (readActiveGroupSessionRole(turn.snapshot, sessionId, turn.now) === 'spectator') {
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
            canRematch: !!state.rematch && canStart(turn),
            alias: player.alias,
            ready,
            answer: player.answers[state.position - 1] ?? null,
            final: state.result !== null
        }
    };
}
