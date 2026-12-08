import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';

import type {
    BodyPose,
    WorldMotion
} from '../challenges/challenge-world.ts';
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

/** Decodes an event from the wire, a draft or the local host into its exact typed shape. */
export function decodeDrawingEvent(value: unknown): Either<DrawingEventRejection, DrawingEvent> {
    const event = isApiJsonObject(value) ? toDrawingEvent(value) : undefined;
    return event === undefined ? Either.ofLeft('malformed-event') : Either.ofRight(event);
}

export function decodeDrawingStroke(value: unknown): Either<DrawingEventRejection, DrawingStroke> {
    if (!isApiJsonObject(value) || !hasExactFields(value, STROKE_FIELDS)) {
        return Either.ofLeft('malformed-event');
    }
    const ink = decodeDrawingInk(value).right;
    const { strokeId, owner } = value;
    if (ink === undefined || !isDrawingIdentifier(owner) || !isDrawingIdentifier(strokeId)) {
        return Either.ofLeft('malformed-event');
    }
    return Either.ofRight({ strokeId, owner, style: ink.style, packed: ink.packed });
}

export function isDrawingIdentifier(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0 && value.length <= MAX_IDENTIFIER_LENGTH;
}

export function isDrawingCounter(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function isWorldMotion(value: unknown): value is WorldMotion {
    return isApiJsonObject(value) && isApiJsonObject(value.props) && Array.isArray(value.ink) &&
        [...Object.values(value.props), ...value.ink].every(isBodyPose);
}

function toDrawingEvent(value: ApiJsonObject): DrawingEvent | undefined {
    switch (value.kind) {
        case 'activate':
            return toActivateEvent(value);
        case 'reserve':
            return toReserveEvent(value);
        case 'release':
        case 'undo':
            return toStrokeEvent(value, value.kind);
        case 'finish':
            return toFinishEvent(value);
        case 'freeze':
            return toFreezeEvent(value);
        case 'result':
            return toResultEvent(value);
        default:
            return undefined;
    }
}

function toActivateEvent(value: ApiJsonObject): DrawingActivateEvent | undefined {
    const { attempt, board, seed } = value;
    if (
        !hasExactFields(value, ['kind', 'attempt', 'board', 'seed']) || !isDrawingCounter(attempt) || attempt === 0 ||
        typeof board !== 'string' || !Array.isArray(seed) || seed.length > MAX_SHAPES
    ) {
        return undefined;
    }
    const strokes = seed.map((entry: unknown) => decodeDrawingStroke(entry).right);
    return strokes.every(isDrawingStroke) ? { kind: 'activate', attempt, board, seed: strokes } : undefined;
}

function toReserveEvent(value: ApiJsonObject): DrawingReserveEvent | undefined {
    const { attempt, strokeId, principalId, sessionId } = value;
    return hasExactFields(value, ['kind', 'attempt', 'strokeId', 'principalId', 'sessionId']) &&
            isDrawingCounter(attempt) &&
            isDrawingIdentifier(strokeId) && isDrawingIdentifier(principalId) && isDrawingIdentifier(sessionId)
        ? { kind: 'reserve', attempt, strokeId, principalId, sessionId }
        : undefined;
}

function toStrokeEvent(
    value: ApiJsonObject,
    kind: 'release' | 'undo'
): DrawingReleaseEvent | DrawingUndoEvent | undefined {
    const { attempt, strokeId } = value;
    return hasExactFields(value, ['kind', 'attempt', 'strokeId']) && isDrawingCounter(attempt) &&
            isDrawingIdentifier(strokeId)
        ? { kind, attempt, strokeId }
        : undefined;
}

function toFinishEvent(value: ApiJsonObject): DrawingFinishEvent | undefined {
    const { attempt, strokeId } = value;
    const ink = decodeDrawingInk(value).right;
    return hasExactFields(value, ['kind', 'attempt', 'strokeId', 'style', 'packed']) && isDrawingCounter(attempt) &&
            isDrawingIdentifier(strokeId) && ink !== undefined
        ? { kind: 'finish', attempt, strokeId, style: ink.style, packed: ink.packed }
        : undefined;
}

function toFreezeEvent(value: ApiJsonObject): DrawingFreezeEvent | undefined {
    const { attempt, expectedSequence } = value;
    return hasExactFields(value, ['kind', 'attempt', 'expectedSequence']) && isDrawingCounter(attempt) &&
            isDrawingCounter(expectedSequence)
        ? { kind: 'freeze', attempt, expectedSequence }
        : undefined;
}

// A result carries the host's frozen-run outcome; unlike drawing edits it tolerates extra fields.
function toResultEvent(value: ApiJsonObject): DrawingResultEvent | undefined {
    const { attempt, frozenSequence, result, motion } = value;
    return isDrawingCounter(attempt) && isDrawingCounter(frozenSequence) && typeof result === 'string' &&
            isWorldMotion(motion)
        ? { kind: 'result', attempt, frozenSequence, result, motion }
        : undefined;
}

function hasExactFields(value: ApiJsonObject, fields: readonly string[]): boolean {
    return Object.keys(value).length === fields.length && fields.every((field) => Object.hasOwn(value, field));
}

function isDrawingStroke(stroke: DrawingStroke | undefined): stroke is DrawingStroke {
    return stroke !== undefined;
}

function isBodyPose(value: unknown): value is BodyPose {
    return Array.isArray(value) && value.length === 4 && value.slice(0, 3).every(Number.isFinite) &&
        typeof value[3] === 'boolean';
}
