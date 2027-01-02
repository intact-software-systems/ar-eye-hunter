import {
    isApiJsonObject,
    type ApiJsonObject,
    type ApiJsonValue
} from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';

import { publicDescription } from './public-description.ts';

export const triviaProtocol = 'trivia';
export const questionCount = 5;
export const letters = ['A', 'B', 'C', 'D'] as const;
export type Letter = typeof letters[number];

export interface TriviaQuestion {
    readonly prompt: string;
    readonly choices: Readonly<Record<Letter, string>>;
}

export interface TriviaReveal {
    readonly correct: Letter;
    readonly explanation: string;
}

export interface TriviaStanding {
    readonly alias: string;
    readonly points: number;
    readonly rank: number;
}

export const triviaScope = { applicationId: 'rallar-party', workspaceId: 'default' };
export const { capacity } = publicDescription;
export const minimumPlayers = 2;
/** By seat, in the order of the alphabet, so players with the same points stay in seat order. */
export const playerNames = ['Atlas', 'Comet', 'Nova', 'Orbit', 'Solis', 'Vega'] as const;

export interface TriviaView {
    /** True for the host, and for any seated player while the host cannot act. */
    readonly host: boolean;
    readonly court?: true;
    readonly roster: readonly string[];
    readonly waiting?: true;
    /** The quiz of this court started without this player. */
    readonly missed?: true;
    readonly invitation?: TriviaRematchInvitation;
    readonly round: TriviaRoundView | null;
    readonly screen?: TriviaScreen;
}

export interface TriviaRematchInvitation {
    readonly matchId: string;
    readonly position: number;
    readonly ready: boolean;
    readonly canRematch: boolean;
}

export interface TriviaRoundView extends TriviaScreen {
    readonly matchId: string;
    readonly ready: boolean;
    readonly canRematch: boolean;
    readonly alias: string;
    readonly answer: Letter | null;
    readonly final: boolean;
}

export interface PublicTriviaView {
    readonly position: number;
    readonly question: TriviaQuestion;
    readonly reveal: TriviaReveal | null;
}

export interface TriviaScreen extends PublicTriviaView {
    readonly opens: number;
    readonly closes: number;
    readonly standings: readonly TriviaStanding[];
}

export function isPublicTriviaView(value: unknown): value is PublicTriviaView {
    if (!isApiJsonObject(value) || !hasExactKeys(value, ['position', 'question', 'reveal'])) {
        return false;
    }
    const { question, reveal, position } = value;
    return typeof position === 'number' && Number.isSafeInteger(position) && position > 0 &&
        position <= questionCount &&
        isApiJsonObject(question) && hasExactKeys(question, ['prompt', 'choices']) &&
        isApiJsonObject(question.choices) && hasExactKeys(question.choices, letters) &&
        (reveal === null || isApiJsonObject(reveal) && hasExactKeys(reveal, ['correct', 'explanation'])) &&
        validQuestion(question, reveal);
}

export function decodeTriviaView(value: ApiJsonValue): TriviaView {
    if (
        !isApiJsonObject(value) || typeof value.host !== 'boolean' || !Array.isArray(value.roster) ||
        (value.court !== undefined &&
            (value.court !== true || value.host || value.screen !== undefined || value.invitation !== undefined)) ||
        !value.roster.every((name) => typeof name === 'string')
    ) {
        throw new TypeError('Invalid Trivia lobby');
    }
    const { round, waiting, missed, invitation } = value;
    if (
        (missed !== undefined && (missed !== true || !waiting)) ||
        (waiting !== undefined && (waiting !== true || round !== null)) ||
        (invitation !== undefined && (!waiting || !isApiJsonObject(invitation) ||
            typeof invitation.matchId !== 'string' || !Number.isSafeInteger(invitation.position) ||
            typeof invitation.ready !== 'boolean' || typeof invitation.canRematch !== 'boolean'))
    ) {
        throw new TypeError('Invalid Trivia waiting room');
    }
    if (
        value.screen !== undefined && (round !== null || waiting || value.host || !validScreen(value.screen) ||
            Object.keys(value.screen).some((key) =>
                !['question', 'position', 'opens', 'closes', 'standings', 'reveal'].includes(key)
            ))
    ) {
        throw new TypeError('Invalid Trivia screen');
    }
    if (
        round !== null && (!validScreen(round) || typeof round.matchId !== 'string' ||
            typeof round.canRematch !== 'boolean' || typeof round.ready !== 'boolean' ||
            typeof round.final !== 'boolean' || typeof round.alias !== 'string' ||
            !(round.answer === null || letters.some((letter) => letter === round.answer)))
    ) {
        throw new TypeError('Invalid Trivia round');
    }
    return value as typeof value & TriviaView;
}

export function receivedTriviaAction(view: TriviaView, action: object): boolean {
    if (!('kind' in action)) {
        return false;
    }
    if (view.invitation && action.kind === 'ready') {
        return view.invitation.ready;
    }
    if (action.kind === 'start') {
        return !!view.missed || view.round !== null && !view.round.final;
    }
    if (
        !view.round || !('matchId' in action) || action.matchId !== view.round.matchId || !('position' in action) ||
        action.position !== view.round.position
    ) {
        return true;
    }
    return action.kind === 'answer'
        ? !!view.round.answer || !!view.round.reveal
        : action.kind === 'ready' && view.round.ready;
}

function validScreen(round: ApiJsonValue): round is ApiJsonObject {
    return isApiJsonObject(round) && validQuestion(round.question, round.reveal) &&
        Number.isSafeInteger(round.position) &&
        Number.isSafeInteger(round.opens) && Number.isSafeInteger(round.closes) &&
        Array.isArray(round.standings) &&
        round.standings.every((row) =>
            isApiJsonObject(row) && typeof row.alias === 'string' && Number.isSafeInteger(row.rank) &&
            Number.isSafeInteger(row.points)
        );
}

function validQuestion(question: ApiJsonValue, reveal: ApiJsonValue) {
    if (!isApiJsonObject(question) || typeof question.prompt !== 'string') {
        return false;
    }
    const { choices } = question;
    return isApiJsonObject(choices) && letters.every((letter) => typeof choices[letter] === 'string') &&
        (reveal === null || isApiJsonObject(reveal) && typeof reveal.explanation === 'string' &&
                letters.some((letter) => letter === reveal.correct));
}
