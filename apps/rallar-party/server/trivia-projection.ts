import type { TemporaryGameProjection, TemporaryGameTurn } from '@shared-server/game/temporary-game.ts';
import { readActiveGroupSessionRole } from '@shared/api/group-spectating.ts';

import { triviaPack } from '../src/trivia-pack.ts';
import { playerNames, type PublicTriviaView, type TriviaView } from '../trivia.ts';
import { computeTriviaRoster } from './trivia-roster.ts';
import type { TriviaState } from './trivia-state.ts';

export function toTriviaPublication(
    { state, snapshot, now }: TemporaryGameTurn<TriviaState>
): TemporaryGameProjection | null {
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

export function toTriviaView(turn: TemporaryGameTurn<TriviaState>): TriviaView {
    const { state, sessionId } = turn;
    const { host, lobby, seats, participants, destination, canStart } = computeTriviaRoster(turn);
    const seating = {
        host,
        ...(destination && { court: true as const }),
        roster: seats.map((_, index) => playerNames[index])
    };
    if (!state) {
        return { ...seating, round: null };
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
    if (lobby) {
        return { ...seating, round: null };
    }
    const player = state.players.find((row) => row.sessionId === sessionId);
    const participant = participants.find((row) => row.sessionId === sessionId);
    const ready =
        state.rematch?.players.some((row) =>
            row.sessionId === sessionId && row.ready && row.participationKey === participant?.participationKey
        ) ?? false;
    if (!player || !seats.includes(sessionId)) {
        const waiting = {
            host,
            roster: [],
            waiting: true,
            ...(destination && !player && { missed: true as const }),
            round: null
        } as const;
        return state.rematch && seats.includes(sessionId)
            ? {
                ...waiting,
                invitation: { matchId: state.matchId, position: state.position, ready, canRematch: canStart }
            }
            : waiting;
    }
    return {
        ...seating,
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

function toPublicTriviaView(state: TriviaState): PublicTriviaView {
    const { question, reveal } = triviaPack.questions[state.position - 1];
    const { A, B, C, D } = question.choices;
    return {
        position: state.position,
        question: { prompt: question.prompt, choices: { A, B, C, D } },
        reveal: state.closed ? { correct: reveal.correct, explanation: reveal.explanation } : null
    };
}
