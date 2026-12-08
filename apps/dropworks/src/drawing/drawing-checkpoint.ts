import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import {
    decodeBase64Url,
    toBase64Url
} from '@shared/encoding/base64url.ts';
import { Either } from '@shared/resilience/Either.ts';

import {
    decodeDrawingStroke,
    isDrawingCounter,
    isDrawingIdentifier,
    isWorldMotion
} from './drawing-event.ts';
import type {
    DrawingReservation,
    DrawingState
} from './drawing-model.ts';
import {
    MAX_SHAPES,
    MAX_STROKE_POINTS
} from './ink.ts';
import type {
    BrushStyle,
    DrawingStroke
} from './ink.ts';

export interface DrawingCheckpointStroke {
    readonly strokeId: string;
    readonly owner: string;
    readonly style: BrushStyle;
    readonly coordinates: string;
}

/** The room checkpoint value: the drawing with each stroke's coordinates packed as base64url bytes. */
export interface DrawingCheckpoint extends Omit<DrawingState, 'strokes'> {
    readonly seed: readonly DrawingCheckpointStroke[];
}

export interface DrawingCheckpointRejection {
    readonly message: string;
}

// Each board coordinate is an unsigned short. Big-endian bytes give every
// browser the same compact seed without placing oversized arrays in room metadata.
const COORDINATE_BYTES = 2;
const POINT_BYTES = 2 * COORDINATE_BYTES;

export function toDrawingCheckpoint(drawing: DrawingState): DrawingCheckpoint {
    return {
        attempt: drawing.attempt,
        board: drawing.board,
        result: drawing.result,
        motion: drawing.motion,
        sequence: drawing.sequence,
        frozen: drawing.frozen,
        frozenSequence: drawing.frozenSequence,
        reservations: drawing.reservations,
        seed: drawing.strokes.map(toCheckpointStroke)
    };
}

export function decodeDrawingCheckpoint(value: unknown): Either<DrawingCheckpointRejection, DrawingState> {
    if (!isApiJsonObject(value) || !Array.isArray(value.seed) || value.seed.length > MAX_SHAPES) {
        return Either.ofLeft({ message: 'Invalid workshop checkpoint.' });
    }
    const strokes: DrawingStroke[] = [];
    for (const entry of value.seed) {
        const stroke = decodeCheckpointStroke(entry);
        if (stroke.left !== undefined) {
            return Either.ofLeft(stroke.left);
        }
        strokes.push(stroke.right!);
    }
    const drawing = toCheckpointDrawing(value, strokes);
    return drawing === undefined
        ? Either.ofLeft({ message: 'Invalid workshop checkpoint.' })
        : Either.ofRight(drawing);
}

function toCheckpointStroke(stroke: DrawingStroke): DrawingCheckpointStroke {
    const bytes = new Uint8Array(stroke.packed.length * COORDINATE_BYTES);
    const view = new DataView(bytes.buffer);
    stroke.packed.forEach((coordinate, index) => view.setUint16(index * COORDINATE_BYTES, coordinate));
    return { strokeId: stroke.strokeId, owner: stroke.owner, style: stroke.style, coordinates: toBase64Url(bytes) };
}

function decodeCheckpointStroke(value: unknown): Either<DrawingCheckpointRejection, DrawingStroke> {
    if (!isApiJsonObject(value) || typeof value.coordinates !== 'string') {
        return Either.ofLeft({ message: 'Missing checkpoint coordinates.' });
    }
    const packed = toPackedCoordinates(value.coordinates);
    const stroke = packed === undefined
        ? undefined
        : decodeDrawingStroke({ strokeId: value.strokeId, owner: value.owner, style: value.style, packed }).right;
    return stroke === undefined
        ? Either.ofLeft({ message: 'Invalid checkpoint stroke.' })
        : Either.ofRight(stroke);
}

function toPackedCoordinates(coordinates: string): number[] | undefined {
    const bytes = decodeBase64Url(coordinates).right;
    if (
        bytes === undefined || bytes.length === 0 || bytes.length % POINT_BYTES !== 0 ||
        bytes.length > MAX_STROKE_POINTS * POINT_BYTES
    ) {
        return undefined;
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const packed: number[] = [];
    for (let offset = 0; offset < bytes.length; offset += COORDINATE_BYTES) {
        packed.push(view.getUint16(offset));
    }
    return packed;
}

function toCheckpointDrawing(value: ApiJsonObject, strokes: readonly DrawingStroke[]): DrawingState | undefined {
    const { attempt, board, result, motion, sequence, frozen, frozenSequence, reservations } = value;
    if (
        !isDrawingCounter(attempt) || typeof board !== 'string' || typeof result !== 'string' ||
        (motion !== null && !isWorldMotion(motion)) || !isDrawingCounter(sequence) || typeof frozen !== 'boolean' ||
        !isDrawingCounter(frozenSequence) || !Array.isArray(reservations) || !reservations.every(isDrawingReservation)
    ) {
        return undefined;
    }
    return { attempt, board, result, motion, sequence, frozen, frozenSequence, strokes, reservations };
}

function isDrawingReservation(value: unknown): value is DrawingReservation {
    return isApiJsonObject(value) && isDrawingIdentifier(value.strokeId) && isDrawingIdentifier(value.principalId) &&
        isDrawingIdentifier(value.sessionId);
}
