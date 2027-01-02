import type { StartedRoomMatch } from '@shared-web/browser/rooms/move-list/match/room-match-state.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import { letters, playerNames, questionCount, type Letter, type TriviaStanding } from '../trivia.ts';
import { computeTriviaStandings } from './compute-trivia-standings.ts';
import { triviaPack } from './trivia-pack.ts';

/** How long a page takes answers to a question. */
const answerMs = 20_000;
/** How long after that an answer may still arrive, so that one given in the last second is not lost on its way. */
const arrivalMs = 4_000;

/** What a seated player adds to the quiz's move list: an answer, or the end of a closed question. */
export type TriviaMove =
    | { readonly kind: 'answer'; readonly question: number; readonly letter: Letter; }
    | { readonly kind: 'next'; readonly question: number; };

export interface AskedQuestion {
    /** Counted from one. */
    readonly position: number;
    readonly opens: number;
    readonly closes: number;
    /** From when the question is closed although an answer is missing. */
    readonly endsFrom: number;
    /** Each seat's answer in seat order, or null while there is none. */
    readonly answers: readonly (Letter | null)[];
    /**
     * Whether the moves close the question: every seat answered, or one of them came at `endsFrom` or later, so that a page
     * whose clock is slow sees it too. Nobody sees the right answer while it is open.
     */
    readonly isClosed: boolean;
}

export interface TriviaQuiz {
    readonly question: AskedQuestion;
    /** The points of every question so far, so a page shows them only while the question is closed. */
    readonly standings: readonly TriviaStanding[];
    readonly isOver: boolean;
}

interface QuizAnswers {
    /** When the last question opened. */
    readonly opens: number;
    /** The answers to each question so far, in seat order. */
    readonly answers: readonly (readonly (Letter | null)[])[];
    /** Whether a move came at the end of the last question or later. */
    readonly isTimeUp: boolean;
    readonly isOver: boolean;
}

/** The list takes any value, so each page skips what the rules do not allow, and all pages get the same quiz. */
export function replayTrivia(moves: readonly RoomMoveList.Move[], list: StartedRoomMatch): TriviaQuiz {
    const { opens, answers, isTimeUp, isOver } = moves.reduce<QuizAnswers>(applyMove, {
        opens: list.openedAtEpochMs,
        answers: [list.seats.map(() => null)],
        isTimeUp: false,
        isOver: false
    });
    const current = answers[answers.length - 1];
    const players = list.seats.map(({ seat }) => ({
        alias: playerNames[seat - 1],
        answers: answers.map((given) => given[seat - 1])
    }));
    return {
        question: {
            position: answers.length,
            opens,
            closes: opens + answerMs,
            endsFrom: toEnd(opens),
            answers: current,
            isClosed: isOver || isTimeUp || !current.includes(null)
        },
        standings: computeTriviaStandings(triviaPack.questions.slice(0, answers.length), players).standings,
        isOver
    };
}

/** Each seat's rank in seat order, or null while the quiz goes on. Seats with the same points share a rank. */
export function computeTriviaRanks(
    moves: readonly RoomMoveList.Move[],
    list: StartedRoomMatch
): readonly number[] | null {
    const { standings, isOver } = replayTrivia(moves, list);
    return isOver
        ? list.seats.map(({ seat }) => standings.find(({ alias }) => alias === playerNames[seat - 1])!.rank)
        : null;
}

function applyMove(earlier: QuizAnswers, { seat, acceptedAtEpochMs, value }: RoomMoveList.Move): QuizAnswers {
    const move = toTriviaMove(value);
    const { opens, answers, isOver } = earlier;
    const isTimeUp = earlier.isTimeUp || acceptedAtEpochMs >= toEnd(opens);
    const quiz = { ...earlier, isTimeUp };
    const current = answers[answers.length - 1];
    if (isOver || move?.question !== answers.length || current[seat - 1] === undefined) {
        return quiz;
    }
    const isLast = answers.length === questionCount;
    if (move.kind === 'answer') {
        if (isTimeUp || current[seat - 1] !== null) {
            return quiz;
        }
        const answered = current.with(seat - 1, move.letter);
        return { ...quiz, answers: answers.with(-1, answered), isOver: isLast && !answered.includes(null) };
    }
    if (current.includes(null) && !isTimeUp) {
        return quiz;
    }
    return isLast
        ? { ...quiz, isOver: true }
        : {
            opens: acceptedAtEpochMs,
            answers: [...answers, current.map(() => null)],
            isTimeUp: false,
            isOver: false
        };
}

function toEnd(opens: number): number {
    return opens + answerMs + arrivalMs;
}

function toTriviaMove(value: ApiJsonValue): TriviaMove | null {
    if (!isApiJsonObject(value) || typeof value.question !== 'number') {
        return null;
    }
    const { kind, question } = value;
    if (kind === 'next') {
        return hasExactKeys(value, ['kind', 'question']) ? { kind, question } : null;
    }
    const letter = letters.find((choice) => choice === value.letter);
    return kind === 'answer' && letter && hasExactKeys(value, ['kind', 'question', 'letter'])
        ? { kind, question, letter }
        : null;
}
