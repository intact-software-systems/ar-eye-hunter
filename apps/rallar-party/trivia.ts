import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';

import { publicDescription } from './public-description.ts';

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

export interface TriviaView {
    readonly host: boolean;
    readonly roster: readonly string[];
    readonly waiting?: true;
    readonly invitation?: { readonly matchId: string; readonly position: number; readonly ready: boolean; };
    readonly round: TriviaRoundView | null;
    readonly screen?: TriviaScreen;
}

export interface TriviaRoundView extends TriviaScreen {
    readonly matchId: string;
    readonly ready: boolean;
    readonly canRematch: boolean;
    readonly alias: string;
    readonly answer: Letter | null;
    readonly final: boolean;
}

export interface TriviaScreen {
    readonly position: number;
    readonly question: TriviaQuestion;
    readonly opens: number;
    readonly closes: number;
    readonly reveal: TriviaReveal | null;
    readonly standings: readonly TriviaStanding[];
}

function validChoices(value: ApiJsonValue) {
    return isApiJsonObject(value) && letters.every((letter) => typeof value[letter] === 'string');
}
export function decodeTriviaView(value: ApiJsonValue): TriviaView {
    if (
        !isApiJsonObject(value) || typeof value.host !== 'boolean' || !Array.isArray(value.roster) ||
        !value.roster.every((name) => typeof name === 'string')
    ) {
        throw new TypeError('Invalid Trivia lobby');
    }
    const { round, waiting, invitation } = value;
    if (
        (waiting !== undefined && (waiting !== true || round !== null)) ||
        (invitation !== undefined && (!waiting || !isApiJsonObject(invitation) ||
            typeof invitation.matchId !== 'string' || !Number.isSafeInteger(invitation.position) ||
            typeof invitation.ready !== 'boolean'))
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

function validScreen(round: ApiJsonValue): round is ApiJsonObject {
    return isApiJsonObject(round) && isApiJsonObject(round.question) && typeof round.question.prompt === 'string' &&
        validChoices(round.question.choices) && Number.isSafeInteger(round.position) &&
        Number.isSafeInteger(round.opens) && Number.isSafeInteger(round.closes) &&
        Array.isArray(round.standings) &&
        round.standings.every((row) =>
            isApiJsonObject(row) && typeof row.alias === 'string' && Number.isSafeInteger(row.rank) &&
            Number.isSafeInteger(row.points)
        ) && (round.reveal === null || isApiJsonObject(round.reveal) && typeof round.reveal.explanation === 'string' &&
                letters.some((letter) => isApiJsonObject(round.reveal) && letter === round.reveal.correct));
}
