import { resolveChallenge } from '../challenges.js';
import { brushes, isBrush, MAX_SHAPES, MAX_STROKE_POINTS } from './ink.js';
import type { RallarCrdtJsonValue } from '@shared/crdt/crdt-types.ts';

export interface DrawingSeat {
    readonly principalId: string;
    readonly sessionId: string;
}

export interface DrawingStroke {
    readonly strokeId: string;
    readonly owner: string;
    readonly style: keyof typeof brushes;
    readonly packed: readonly number[];
}

export interface DrawingReservation extends DrawingSeat {
    readonly strokeId: string;
}

export interface DrawingState {
    readonly attempt: number;
    readonly board: string;
    readonly result: string;
    readonly motion: RallarCrdtJsonValue;
    readonly sequence: number;
    readonly frozen: boolean;
    readonly frozenSequence: number;
    readonly abandoned: boolean;
    readonly strokes: readonly DrawingStroke[];
    readonly reservations: readonly DrawingReservation[];
    readonly contributions: readonly (DrawingSeat & { updateId: string; sequence: number })[];
    readonly usedStrokeIds: readonly string[];
}

export function emptyDrawing(): DrawingState {
    return { attempt: 0, board: '', result: '', motion: null, sequence: 0, frozen: false, frozenSequence: 0, abandoned: false, strokes: [], reservations: [], contributions: [], usedStrokeIds: [] };
}

export function drawingObject(value: RallarCrdtJsonValue | undefined): value is { readonly [key: string]: RallarCrdtJsonValue } {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function drawingIdentifier(value: RallarCrdtJsonValue | undefined): value is string {
    return typeof value === 'string' && value.length > 0 && value.length <= 256;
}

export function validDrawingInk(value: RallarCrdtJsonValue | undefined): value is { readonly [key: string]: RallarCrdtJsonValue } & Pick<DrawingStroke, 'style' | 'packed'> {
    return drawingObject(value) && isBrush(value.style) &&
        Array.isArray(value.packed) && value.packed.length >= 2 && value.packed.length <= MAX_STROKE_POINTS * 2 &&
        value.packed.length % 2 === 0 && value.packed.every((n, i) =>
            Number.isInteger(n) && n >= 0 && n <= (i % 2 ? 900 : 1600));
}

/** Caller authorizes host commands and supplies the authenticated seat. */
export function applyDrawingEvent(state: DrawingState, event: RallarCrdtJsonValue, actor: DrawingSeat): DrawingState | null {
    const sequence = state.sequence + 1;
    if (!drawingObject(event)) return null;
    if (event.kind === 'result') {
        if (event.attempt !== state.attempt || !state.frozen || state.abandoned || state.result ||
            event.frozenSequence !== state.frozenSequence || typeof event.result !== 'string' ||
            !Object.hasOwn(resolveChallenge(state.board)?.results ?? {}, event.result) || !validMotion(event.motion, state.strokes.length)) return null;
        return { ...state, sequence, result: event.result, motion: event.motion };
    }
    if (state.frozen) return null;
    if (!hasDrawingFields(event)) return null;
    if (event.kind === 'activate') {
        if (state.sequence !== 0 || !Number.isSafeInteger(event.attempt) || Number(event.attempt) <= 0 || typeof event.board !== 'string' || !resolveChallenge(event.board) ||
            !Array.isArray(event.seed) || event.seed.length > MAX_SHAPES) return null;
        const strokes: DrawingStroke[] = [];
        for (const seed of event.seed) {
            if (!drawingObject(seed) || Object.keys(seed).length !== 4 || !validDrawingInk(seed) || !drawingIdentifier(seed.owner) || !drawingIdentifier(seed.strokeId) ||
                strokes.some(stroke => stroke.strokeId === seed.strokeId)) return null;
            strokes.push({ strokeId: seed.strokeId, owner: seed.owner, style: seed.style, packed: seed.packed });
        }
        return { ...state, sequence, attempt: Number(event.attempt), board: event.board, strokes, usedStrokeIds: strokes.map(s => s.strokeId) };
    }
    if (!state.attempt || event.attempt !== state.attempt) return null;
    if (event.kind === 'abandon') {
        return event.expectedSequence === state.sequence
            ? { ...state, sequence, frozen: true, frozenSequence: sequence, abandoned: true, reservations: [] } : null;
    }
    if (event.kind === 'freeze') {
        return event.expectedSequence === state.sequence && state.strokes.length > 0 && state.reservations.length === 0
            ? { ...state, sequence, frozen: true, frozenSequence: sequence } : null;
    }
    const strokeId = event.strokeId;
    if (!drawingIdentifier(strokeId)) return null;
    const reservation = state.reservations.find(r => r.strokeId === strokeId);
    switch (event.kind) {
        case 'reserve': {
            if (!drawingIdentifier(event.principalId) || !drawingIdentifier(event.sessionId) || state.usedStrokeIds.includes(strokeId) ||
                state.strokes.length + state.reservations.length >= MAX_SHAPES ||
                state.reservations.some(r => r.principalId === event.principalId)) return null;
            return { ...state, sequence, usedStrokeIds: [...state.usedStrokeIds, strokeId],
                reservations: [...state.reservations, { strokeId, principalId: event.principalId, sessionId: event.sessionId }] };
        }
        case 'release':
            return reservation ? { ...state, sequence, reservations: state.reservations.filter(r => r !== reservation) } : null;
        case 'finish':
            if (!reservation || reservation.principalId !== actor.principalId || reservation.sessionId !== actor.sessionId ||
                !validDrawingInk(event)) return null;
            return { ...state, sequence, reservations: state.reservations.filter(r => r !== reservation),
                strokes: [...state.strokes, { strokeId, owner: actor.principalId, style: event.style, packed: event.packed }] };
        case 'undo': {
            const latest = [...state.strokes].reverse().find(stroke => stroke.owner === actor.principalId);
            return latest?.strokeId === strokeId ? { ...state, sequence, strokes: state.strokes.filter(s => s !== latest) } : null;
        }
        default: return null;
    }
}

function hasDrawingFields(event: { readonly [key: string]: RallarCrdtJsonValue }): boolean {
    switch (event.kind) {
        case 'activate': return Object.keys(event).length === 4;
        case 'reserve': return Object.keys(event).length === 5;
        case 'finish': return Object.keys(event).length === 5;
        case 'release':
        case 'undo':
        case 'abandon':
        case 'freeze': return Object.keys(event).length === 3;
        default: return false;
    }
}

function validMotion(motion: RallarCrdtJsonValue, inkCount: number): boolean {
    if (!drawingObject(motion) || !drawingObject(motion.props) || !Array.isArray(motion.ink) || motion.ink.length !== inkCount) return false;
    return [...Object.values(motion.props), ...motion.ink].every(pose => Array.isArray(pose) && pose.length === 4 &&
        pose.slice(0, 3).every(Number.isFinite) && typeof pose[3] === 'boolean');
}
