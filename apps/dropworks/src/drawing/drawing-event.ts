import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';
import { Either } from '@shared/resilience/Either.ts';

import { isWorldMotion } from '../challenges/challenge-world.ts';
import type { WorldMotion } from '../challenges/challenge-world.ts';
import {
    decodeDrawingInk,
    MAX_SHAPES
} from './ink.ts';
import type {
    DrawingInk,
    DrawingStroke
} from './ink.ts';

export interface DrawingActivateEvent {
    readonly kind: 'activate';
    readonly attempt: number;
    readonly board: string;
    readonly seed: readonly DrawingStroke[];
}

export interface DrawingReserveEvent {
    readonly kind: 'reserve';
    readonly attempt: number;
    readonly strokeId: string;
    readonly principalId: string;
    readonly sessionId: string;
}

export interface DrawingReleaseEvent {
    readonly kind: 'release';
    readonly attempt: number;
    readonly strokeId: string;
}

export interface DrawingFinishEvent extends DrawingInk {
    readonly kind: 'finish';
    readonly attempt: number;
    readonly strokeId: string;
}

export interface DrawingUndoEvent {
    readonly kind: 'undo';
    readonly attempt: number;
    readonly strokeId: string;
}

export interface DrawingFreezeEvent {
    readonly kind: 'freeze';
    readonly attempt: number;
    readonly expectedSequence: number;
}

export interface DrawingResultEvent {
    readonly kind: 'result';
    readonly attempt: number;
    readonly frozenSequence: number;
    readonly result: string;
    readonly motion: WorldMotion;
}

export type DrawingEvent =
    | DrawingActivateEvent
    | DrawingReserveEvent
    | DrawingReleaseEvent
    | DrawingFinishEvent
    | DrawingUndoEvent
    | DrawingFreezeEvent
    | DrawingResultEvent;

export type DrawingEventRejection = 'malformed-event';

const MAX_IDENTIFIER_LENGTH = 256;
const STROKE_FIELDS = ['strokeId', 'owner', 'style', 'packed'];
const ACTIVATE_FIELDS = ['kind', 'attempt', 'board', 'seed'];
const RESERVE_FIELDS = ['kind', 'attempt', 'strokeId', 'principalId', 'sessionId'];
const STROKE_EVENT_FIELDS = ['kind', 'attempt', 'strokeId'];
const FINISH_FIELDS = ['kind', 'attempt', 'strokeId', 'style', 'packed'];
const FREEZE_FIELDS = ['kind', 'attempt', 'expectedSequence'];

/** Decodes an event from the wire, a draft or the local host into its exact typed shape. */
export function decodeDrawingEvent(value: unknown): Either<DrawingEventRejection, DrawingEvent> {
    return isApiJsonObject(value) ? decodeEventByKind(value) : Either.ofLeft('malformed-event');
}

export function decodeDrawingStroke(value: unknown): Either<DrawingEventRejection, DrawingStroke> {
    if (!isApiJsonObject(value) || !hasExactKeys(value, STROKE_FIELDS)) {
        return Either.ofLeft('malformed-event');
    }
    const ink = decodeDrawingInk(value).right;
    const { strokeId, owner } = value;
    return ink !== undefined && isDrawingIdentifier(owner) && isDrawingIdentifier(strokeId)
        ? Either.ofRight({ strokeId, owner, style: ink.style, packed: ink.packed })
        : Either.ofLeft('malformed-event');
}

export function isDrawingIdentifier(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0 && value.length <= MAX_IDENTIFIER_LENGTH;
}

export function isDrawingCounter(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function decodeEventByKind(value: ApiJsonObject): Either<DrawingEventRejection, DrawingEvent> {
    switch (value.kind) {
        case 'activate':
            return decodeActivateEvent(value);
        case 'reserve':
            return decodeReserveEvent(value);
        case 'release':
        case 'undo':
            return decodeStrokeEvent(value, value.kind);
        case 'finish':
            return decodeFinishEvent(value);
        case 'freeze':
            return decodeFreezeEvent(value);
        case 'result':
            return decodeResultEvent(value);
        default:
            return Either.ofLeft('malformed-event');
    }
}

function decodeActivateEvent(value: ApiJsonObject): Either<DrawingEventRejection, DrawingActivateEvent> {
    const { attempt, board, seed } = value;
    if (
        !hasExactKeys(value, ACTIVATE_FIELDS) || !isDrawingCounter(attempt) || attempt === 0 ||
        typeof board !== 'string' || !Array.isArray(seed) || seed.length > MAX_SHAPES
    ) {
        return Either.ofLeft('malformed-event');
    }
    const strokes = seed.map((entry) => decodeDrawingStroke(entry).right);
    return strokes.every(isDrawingStroke)
        ? Either.ofRight({ kind: 'activate', attempt, board, seed: strokes })
        : Either.ofLeft('malformed-event');
}

function decodeReserveEvent(value: ApiJsonObject): Either<DrawingEventRejection, DrawingReserveEvent> {
    const { attempt, strokeId, principalId, sessionId } = value;
    return hasExactKeys(value, RESERVE_FIELDS) && isDrawingCounter(attempt) && isDrawingIdentifier(strokeId) &&
            isDrawingIdentifier(principalId) && isDrawingIdentifier(sessionId)
        ? Either.ofRight({ kind: 'reserve', attempt, strokeId, principalId, sessionId })
        : Either.ofLeft('malformed-event');
}

function decodeStrokeEvent(
    value: ApiJsonObject,
    kind: 'release' | 'undo'
): Either<DrawingEventRejection, DrawingReleaseEvent | DrawingUndoEvent> {
    const { attempt, strokeId } = value;
    return hasExactKeys(value, STROKE_EVENT_FIELDS) && isDrawingCounter(attempt) && isDrawingIdentifier(strokeId)
        ? Either.ofRight({ kind, attempt, strokeId })
        : Either.ofLeft('malformed-event');
}

function decodeFinishEvent(value: ApiJsonObject): Either<DrawingEventRejection, DrawingFinishEvent> {
    const { attempt, strokeId } = value;
    const ink = decodeDrawingInk(value).right;
    return hasExactKeys(value, FINISH_FIELDS) && isDrawingCounter(attempt) && isDrawingIdentifier(strokeId) &&
            ink !== undefined
        ? Either.ofRight({ kind: 'finish', attempt, strokeId, style: ink.style, packed: ink.packed })
        : Either.ofLeft('malformed-event');
}

function decodeFreezeEvent(value: ApiJsonObject): Either<DrawingEventRejection, DrawingFreezeEvent> {
    const { attempt, expectedSequence } = value;
    return hasExactKeys(value, FREEZE_FIELDS) && isDrawingCounter(attempt) && isDrawingCounter(expectedSequence)
        ? Either.ofRight({ kind: 'freeze', attempt, expectedSequence })
        : Either.ofLeft('malformed-event');
}

// A result carries the host's frozen-run outcome; unlike drawing edits it tolerates extra fields.
function decodeResultEvent(value: ApiJsonObject): Either<DrawingEventRejection, DrawingResultEvent> {
    const { attempt, frozenSequence, result, motion } = value;
    return isDrawingCounter(attempt) && isDrawingCounter(frozenSequence) && typeof result === 'string' &&
            isWorldMotion(motion)
        ? Either.ofRight({ kind: 'result', attempt, frozenSequence, result, motion })
        : Either.ofLeft('malformed-event');
}

function isDrawingStroke(stroke: DrawingStroke | undefined): stroke is DrawingStroke {
    return stroke !== undefined;
}
