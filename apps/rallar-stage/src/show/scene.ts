import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';

export const SHOW_LINE_MAX_LENGTH = 160;
export const POLL_QUESTION_MAX_LENGTH = 120;
export const CHOICE_MAX_LENGTH = 40;
/** Of a guest's question. */
export const QUESTION_MAX_LENGTH = 120;
/** Of a guest on stage. Together with the name it takes as much of the big screen as a question does. */
export const GUEST_LINE_MAX_LENGTH = 120;
export const CHOICE_LIMITS = { fewest: 2, most: 4 } as const;

interface LineScene {
    readonly kind: 'line';
    /** Empty until the host writes one. */
    readonly line: string;
}

/** While guests vote. It tells how many have voted, but neither what they chose nor that an answer is right. */
export interface PollScene {
    readonly kind: 'poll';
    /** The revision that opened the vote. */
    readonly pollId: number;
    readonly question: string;
    readonly choices: readonly string[];
    /** The random ids of the votes that count now, one for each guest who voted. */
    readonly receivedIds: readonly string[];
}

export interface ResultScene {
    readonly kind: 'result';
    readonly pollId: number;
    readonly question: string;
    readonly choices: readonly string[];
    /** The votes for each choice, in the order of the choices. */
    readonly totals: readonly number[];
    /** The position of the right answer; null when the host marked none. */
    readonly rightChoice: number | null;
    /** The random ids of the votes that counted, so a phone knows when its own came too late. */
    readonly receivedIds: readonly string[];
}

export interface QuestionsScene {
    readonly kind: 'questions';
    /** The guest's question on the big screen. */
    readonly shown: { readonly text: string; readonly askedBy: string; } | null;
    /** The random ids of the questions the host still has to look at. */
    readonly waitingIds: readonly string[];
    /** The random ids of the questions the host is done with, each guest's last one. */
    readonly doneIds: readonly string[];
}

export interface StageLine {
    /** Grows with every line of one turn, so that an older one that comes late changes nothing. */
    readonly order: number;
    readonly text: string;
}

/** One guest's turn on stage, until the host shows something else. */
export interface GuestScene {
    readonly kind: 'guest';
    /** The revision that began the turn. */
    readonly turnId: number;
    /** Whose page alone may change the line. */
    readonly principalId: string;
    readonly name: string;
    /** The guest's newest line; null before the first. */
    readonly line: StageLine | null;
}

/** What the big screen and the phones show now. */
export type Scene = LineScene | PollScene | ResultScene | QuestionsScene | GuestScene;

/** A vote or a guest has the big screen, and another step would throw the votes or the guest out. */
export function isTakenUp({ kind }: Scene): boolean {
    return kind === 'poll' || kind === 'guest';
}

export function decodeScene(scene: ApiJsonValue): Scene | undefined {
    if (!isApiJsonObject(scene)) {
        return undefined;
    }
    switch (scene.kind) {
        case 'line':
            return decodeLine(scene);
        case 'poll':
            return decodePoll(scene);
        case 'result':
            return decodeResult(scene);
        case 'questions':
            return decodeQuestions(scene);
        case 'guest':
            return decodeGuest(scene);
        default:
            return undefined;
    }
}

function decodeLine(scene: ApiJsonObject): LineScene | undefined {
    return hasExactKeys(scene, ['kind', 'line']) && isText(scene.line, SHOW_LINE_MAX_LENGTH)
        ? { kind: 'line', line: scene.line }
        : undefined;
}

function decodePoll(scene: ApiJsonObject): PollScene | undefined {
    const { pollId, question, choices, receivedIds } = scene;
    return hasExactKeys(scene, ['kind', 'pollId', 'question', 'choices', 'receivedIds']) &&
            typeof pollId === 'number' && isText(question, POLL_QUESTION_MAX_LENGTH) && isChoices(choices) &&
            isTextList(receivedIds)
        ? { kind: 'poll', pollId, question, choices, receivedIds }
        : undefined;
}

function decodeResult(scene: ApiJsonObject): ResultScene | undefined {
    const { pollId, question, choices, totals, rightChoice, receivedIds } = scene;
    return hasExactKeys(scene, ['kind', 'pollId', 'question', 'choices', 'totals', 'rightChoice', 'receivedIds']) &&
            typeof pollId === 'number' && isText(question, POLL_QUESTION_MAX_LENGTH) && isChoices(choices) &&
            isNumberList(totals) && totals.length === choices.length &&
            (rightChoice === null || typeof rightChoice === 'number') && isTextList(receivedIds)
        ? { kind: 'result', pollId, question, choices, totals, rightChoice, receivedIds }
        : undefined;
}

function decodeQuestions(scene: ApiJsonObject): QuestionsScene | undefined {
    const { shown, waitingIds, doneIds } = scene;
    if (
        !hasExactKeys(scene, ['kind', 'shown', 'waitingIds', 'doneIds']) || !isTextList(waitingIds) ||
        !isTextList(doneIds)
    ) {
        return undefined;
    }
    if (shown === null) {
        return { kind: 'questions', shown, waitingIds, doneIds };
    }
    return isApiJsonObject(shown) && hasExactKeys(shown, ['text', 'askedBy']) &&
            isText(shown.text, QUESTION_MAX_LENGTH) && typeof shown.askedBy === 'string'
        ? { kind: 'questions', shown: { text: shown.text, askedBy: shown.askedBy }, waitingIds, doneIds }
        : undefined;
}

function decodeGuest(scene: ApiJsonObject): GuestScene | undefined {
    const { turnId, principalId, name } = scene;
    const line = scene.line === null ? null : decodeStageLine(scene.line);
    return hasExactKeys(scene, ['kind', 'turnId', 'principalId', 'name', 'line']) && typeof turnId === 'number' &&
            typeof principalId === 'string' && typeof name === 'string' && line !== undefined
        ? { kind: 'guest', turnId, principalId, name, line }
        : undefined;
}

export function decodeStageLine(line: ApiJsonValue): StageLine | undefined {
    if (!isApiJsonObject(line) || !hasExactKeys(line, ['order', 'text'])) {
        return undefined;
    }
    const { order, text } = line;
    return typeof order === 'number' && Number.isSafeInteger(order) &&
            isText(text, GUEST_LINE_MAX_LENGTH) && text.trim().length > 0
        ? { order, text }
        : undefined;
}

function isText(value: ApiJsonValue, maxLength: number): value is string {
    return typeof value === 'string' && value.length <= maxLength;
}

function isChoices(value: ApiJsonValue): value is readonly string[] {
    return isTextList(value) && value.length >= CHOICE_LIMITS.fewest && value.length <= CHOICE_LIMITS.most &&
        value.every((choice) => choice.length <= CHOICE_MAX_LENGTH);
}

function isTextList(value: ApiJsonValue): value is readonly string[] {
    return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

function isNumberList(value: ApiJsonValue): value is readonly number[] {
    return Array.isArray(value) && value.every((entry) => typeof entry === 'number');
}
