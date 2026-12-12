import { isOneLine } from '../challenges/one-line.ts';
import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import type {
    ApiJsonObject,
    ApiJsonValue
} from '@shared/api/api-json-value.ts';
import {
    decodeBase64Url,
    toBase64Url
} from '@shared/encoding/base64url.ts';
import { Either } from '@shared/resilience/Either.ts';

import { resolveChallenge } from '../challenges/challenge-catalog.ts';
import { isWorldMotion } from '../challenges/challenge-world.ts';
import {
    decodeDrawingStroke,
    isDrawingCounter,
    isDrawingIdentifier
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

export interface DrawingCheckpointStroke extends ApiJsonObject {
    readonly strokeId: string;
    readonly owner: string;
    readonly style: BrushStyle;
    readonly coordinates: string;
}

/** The room checkpoint value: the drawing as JSON, with each stroke's coordinates packed as base64url bytes. */
export interface DrawingCheckpoint
    extends
        Pick<DrawingState, 'attempt' | 'board' | 'result' | 'sequence' | 'frozen' | 'frozenSequence'>,
        ApiJsonObject {
    // `WorldMotion` and `DrawingReservation` are interfaces without an index signature, so a JSON value holds copies.
    readonly motion: ApiJsonObject | null;
    readonly reservations: readonly ApiJsonObject[];
    readonly seed: readonly DrawingCheckpointStroke[];
}

export type DrawingCheckpointRejection = 'invalid-checkpoint' | 'missing-coordinates' | 'invalid-stroke';

/** The player-facing problem the workshop reports when a stored checkpoint cannot be restored. */
export const DRAWING_CHECKPOINT_MESSAGES: Readonly<Record<DrawingCheckpointRejection, string>> = {
    'invalid-checkpoint': 'Invalid workshop checkpoint.',
    'missing-coordinates': 'Missing checkpoint coordinates.',
    'invalid-stroke': 'Invalid checkpoint stroke.'
};

/** Tells a stored drawing this build cannot restore apart from a rule rejection of the same write. */
export function isDrawingCheckpointRejection(rejection: string): rejection is DrawingCheckpointRejection {
    return Object.hasOwn(DRAWING_CHECKPOINT_MESSAGES, rejection);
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
        motion: drawing.motion === null ? null : { props: drawing.motion.props, ink: drawing.motion.ink },
        sequence: drawing.sequence,
        frozen: drawing.frozen,
        frozenSequence: drawing.frozenSequence,
        reservations: drawing.reservations.map(({ strokeId, principalId, sessionId }) => ({
            strokeId,
            principalId,
            sessionId
        })),
        seed: drawing.strokes.map(toCheckpointStroke)
    };
}

export function decodeDrawingCheckpoint(value: unknown): Either<DrawingCheckpointRejection, DrawingState> {
    if (!isApiJsonObject(value) || !Array.isArray(value.seed) || value.seed.length > MAX_SHAPES) {
        return Either.ofLeft('invalid-checkpoint');
    }
    const checkpoint = value;
    return decodeCheckpointSeed(value.seed).flatMap(
        (rejection) => Either.ofLeft(rejection),
        (strokes) => decodeCheckpointDrawing(checkpoint, strokes)
    );
}

function toCheckpointStroke(stroke: DrawingStroke): DrawingCheckpointStroke {
    const bytes = new Uint8Array(stroke.packed.length * COORDINATE_BYTES);
    const view = new DataView(bytes.buffer);
    stroke.packed.forEach((coordinate, index) => view.setUint16(index * COORDINATE_BYTES, coordinate));
    return { strokeId: stroke.strokeId, owner: stroke.owner, style: stroke.style, coordinates: toBase64Url(bytes) };
}

/** Decodes the strokes in order and reports the first one that cannot be restored. */
function decodeCheckpointSeed(
    seed: readonly ApiJsonValue[]
): Either<DrawingCheckpointRejection, readonly DrawingStroke[]> {
    return seed.reduce(
        (decoded, entry) =>
            decoded.flatMap(
                (rejection) => Either.ofLeft(rejection),
                (strokes) => decodeCheckpointStroke(entry).mapRight((stroke) => [...strokes, stroke])
            ),
        Either.ofRight<DrawingCheckpointRejection, readonly DrawingStroke[]>([])
    );
}

function decodeCheckpointStroke(value: ApiJsonValue): Either<DrawingCheckpointRejection, DrawingStroke> {
    if (!isApiJsonObject(value) || typeof value.coordinates !== 'string') {
        return Either.ofLeft('missing-coordinates');
    }
    const { strokeId, owner, style } = value;
    return decodePackedCoordinates(value.coordinates).flatMap(
        (rejection) => Either.ofLeft(rejection),
        (packed) =>
            decodeDrawingStroke({ strokeId, owner, style, packed }).mapLeft(
                (): DrawingCheckpointRejection => 'invalid-stroke'
            )
    );
}

function decodePackedCoordinates(coordinates: string): Either<DrawingCheckpointRejection, readonly number[]> {
    const bytes = decodeBase64Url(coordinates).right;
    if (
        bytes === undefined || bytes.length === 0 || bytes.length % POINT_BYTES !== 0 ||
        bytes.length > MAX_STROKE_POINTS * POINT_BYTES
    ) {
        return Either.ofLeft('invalid-stroke');
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const packed: number[] = [];
    for (let offset = 0; offset < bytes.length; offset += COORDINATE_BYTES) {
        packed.push(view.getUint16(offset));
    }
    return Either.ofRight(packed);
}

function decodeCheckpointDrawing(
    value: ApiJsonObject,
    strokes: readonly DrawingStroke[]
): Either<DrawingCheckpointRejection, DrawingState> {
    const { attempt, board, result, motion, sequence, frozen, frozenSequence, reservations } = value;
    if (
        !isDrawingCounter(attempt) || !isKnownBoard(board) || typeof result !== 'string' ||
        (motion !== null && !isWorldMotion(motion)) || !isDrawingCounter(sequence) || typeof frozen !== 'boolean' ||
        !isDrawingCounter(frozenSequence) || !Array.isArray(reservations) || !reservations.every(isDrawingReservation)
    ) {
        return Either.ofLeft('invalid-checkpoint');
    }
    if (isOneLine(board) && strokes.length + reservations.length > 1) {
        return Either.ofLeft('invalid-checkpoint');
    }
    return Either.ofRight({ attempt, board, result, motion, sequence, frozen, frozenSequence, strokes, reservations });
}

// A checkpoint carries no build version, so a director on another build can store a board this catalog lacks.
function isKnownBoard(value: unknown): value is string {
    return typeof value === 'string' && resolveChallenge(value) !== undefined;
}

function isDrawingReservation(value: unknown): value is DrawingReservation {
    return isApiJsonObject(value) && isDrawingIdentifier(value.strokeId) && isDrawingIdentifier(value.principalId) &&
        isDrawingIdentifier(value.sessionId);
}
