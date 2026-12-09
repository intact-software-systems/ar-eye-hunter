import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';
import { Either } from '@shared/resilience/Either.ts';

import type { WorldMotion } from '../challenges/challenge-world.ts';
import { decodeDrawingInk } from './ink.ts';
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

/** An event before its writer stamps the attempt it works in; over a union, each kind keeps its own fields. */
export type UnstampedDrawingEvent<Event extends DrawingEvent> = Event extends DrawingEvent ? Omit<Event, 'attempt'> :
    never;

/** A player's own edit: the only events a peer sends the host or a device keeps as a draft. */
export type DrawingContribution = DrawingFinishEvent | DrawingUndoEvent;

export type DrawingEventRejection = 'malformed-event';

const MAX_IDENTIFIER_LENGTH = 256;
const STROKE_FIELDS = ['strokeId', 'owner', 'style', 'packed'];
const UNDO_FIELDS = ['kind', 'attempt', 'strokeId'];
const FINISH_FIELDS = ['kind', 'attempt', 'strokeId', 'style', 'packed'];

/** Decodes a contribution from the wire or a kept draft into its exact typed shape. */
export function decodeDrawingContribution(value: unknown): Either<DrawingEventRejection, DrawingContribution> {
    if (!isApiJsonObject(value)) {
        return Either.ofLeft('malformed-event');
    }
    switch (value.kind) {
        case 'finish':
            return decodeFinishEvent(value);
        case 'undo':
            return decodeUndoEvent(value);
        default:
            return Either.ofLeft('malformed-event');
    }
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

function decodeUndoEvent(value: ApiJsonObject): Either<DrawingEventRejection, DrawingUndoEvent> {
    const { attempt, strokeId } = value;
    return hasExactKeys(value, UNDO_FIELDS) && isDrawingCounter(attempt) && isDrawingIdentifier(strokeId)
        ? Either.ofRight({ kind: 'undo', attempt, strokeId })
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
