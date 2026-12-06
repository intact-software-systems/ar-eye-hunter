import type { RallarCrdtDurableUpdateRecord } from './crdt-durable-log.ts';
import type { ApiJsonValue } from '../api/api-json-value.ts';
import type { GroupRef } from '../api/group-types.ts';
import type { RallarCrdtDocumentRef, RallarCrdtJsonValue, RallarCrdtUpdateEnvelope } from './crdt-types.ts';

/** The committed drawing outbox records its delivery provenance with this cluster-wide publisher identity. */
export const DRAWING_APPEND_PUBLISHER = 'rallar-server:dropworks-drawing';
export const DRAWING_UPDATE_BYTES = 64 * 1024;
export const DROPWORKS_DRAWING_TYPE = 'dropworks-drawing-v1';

export interface DrawingSeat {
    readonly principalId: string;
    readonly sessionId: string;
}

export interface DrawingStroke {
    readonly strokeId: string;
    readonly owner: string;
    readonly style: 'paint' | 'pencil' | 'chalk';
    readonly packed: readonly number[];
}

export interface DrawingReservation extends DrawingSeat {
    readonly strokeId: string;
}

export interface DrawingState {
    readonly attempt: number;
    readonly sequence: number;
    readonly frozen: boolean;
    readonly abandoned: boolean;
    readonly strokes: readonly DrawingStroke[];
    readonly reservations: readonly DrawingReservation[];
    readonly usedStrokeIds: readonly string[];
}

export function emptyDrawing(): DrawingState {
    return { attempt: 0, sequence: 0, frozen: false, abandoned: false, strokes: [], reservations: [], usedStrokeIds: [] };
}

export function drawingDocumentMatches(document: RallarCrdtDocumentRef, room: GroupRef, attempt: ApiJsonValue | undefined): boolean {
    return Number.isSafeInteger(attempt) && Number(attempt) > 0 &&
        document.scope === 'room' && document.documentType === DROPWORKS_DRAWING_TYPE &&
        document.documentId === room.groupId + '.' + attempt &&
        room.applicationId === 'dropworks' && document.applicationId === room.applicationId &&
        document.workspaceId === room.workspaceId && document.roomRef?.applicationId === room.applicationId &&
        document.roomRef.workspaceId === room.workspaceId && document.roomRef.groupId === room.groupId &&
        document.principalId === undefined && document.customScope === undefined;
}

function object(value: RallarCrdtJsonValue | undefined): value is { readonly [key: string]: RallarCrdtJsonValue } {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function identifier(value: RallarCrdtJsonValue | undefined): value is string {
    return typeof value === 'string' && value.length > 0 && value.length <= 256;
}

export function validDrawingInk(value: RallarCrdtJsonValue | undefined): value is { readonly [key: string]: RallarCrdtJsonValue } & Pick<DrawingStroke, 'style' | 'packed'> {
    return object(value) && (value.style === 'paint' || value.style === 'pencil' || value.style === 'chalk') &&
        Array.isArray(value.packed) && value.packed.length >= 2 && value.packed.length <= 288 &&
        value.packed.length % 2 === 0 && value.packed.every((n, i) =>
            Number.isInteger(n) && n >= 0 && n <= (i % 2 ? 900 : 1600));
}

export function drawingEvent(update: RallarCrdtUpdateEnvelope) {
    const batch = update.payload;
    const operation = batch.operations[0];
    if (batch.encryption || batch.undo || batch.redo || batch.operations.length !== 1 ||
        operation?.kind !== 'map.set' || operation.path.length !== 1 || operation.path[0] !== 'events' ||
        !identifier(operation.key) || !object(operation.value)) return null;
    return { key: operation.key, value: operation.value };
}

/** Caller authorizes host commands and supplies the authenticated seat. */
export function applyDrawingEvent(state: DrawingState, event: RallarCrdtJsonValue, actor: DrawingSeat): DrawingState | null {
    const sequence = state.sequence + 1;
    if (!object(event) || state.frozen) return null;
    if (!hasDrawingFields(event)) return null;
    if (event.kind === 'activate') {
        if (state.sequence !== 0 || !Number.isSafeInteger(event.attempt) || Number(event.attempt) <= 0 ||
            !Array.isArray(event.seed) || event.seed.length > 16) return null;
        const strokes: DrawingStroke[] = [];
        for (const seed of event.seed) {
            if (!object(seed) || Object.keys(seed).length !== 4 || !validDrawingInk(seed) || !identifier(seed.owner) || !identifier(seed.strokeId) ||
                strokes.some(stroke => stroke.strokeId === seed.strokeId)) return null;
            strokes.push({ strokeId: seed.strokeId, owner: seed.owner, style: seed.style, packed: seed.packed });
        }
        return { ...state, sequence, attempt: Number(event.attempt), strokes, usedStrokeIds: strokes.map(s => s.strokeId) };
    }
    if (!state.attempt || event.attempt !== state.attempt) return null;
    if (event.kind === 'abandon') {
        return event.expectedSequence === state.sequence
            ? { ...state, sequence, frozen: true, abandoned: true, reservations: [] } : null;
    }
    if (event.kind === 'freeze') {
        return event.expectedSequence === state.sequence && state.strokes.length > 0 && state.reservations.length === 0
            ? { ...state, sequence, frozen: true } : null;
    }
    const strokeId = event.strokeId;
    if (!identifier(strokeId)) return null;
    const reservation = state.reservations.find(r => r.strokeId === strokeId);
    switch (event.kind) {
        case 'reserve': {
            if (!identifier(event.principalId) || !identifier(event.sessionId) || state.usedStrokeIds.includes(strokeId) ||
                state.strokes.length + state.reservations.length >= 16 ||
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

export function isDropworksDrawingDocument(document: RallarCrdtDocumentRef, room = document.roomRef): boolean {
    if (!room || typeof document.documentId !== 'string') return false;
    const attempt = Number(document.documentId.slice(room.groupId.length + 1));
    return drawingDocumentMatches(document, room, attempt);
}

export function applyCommittedDrawingRecord(state: DrawingState, record: RallarCrdtDurableUpdateRecord): DrawingState | null {
    const event = drawingEvent(record.update);
    return event && record.append.appendSequence === state.sequence + 1 ? applyDrawingEvent(state, event.value, record.append) : null;
}

function hasDrawingFields(event: { readonly [key: string]: RallarCrdtJsonValue }): boolean {
    switch (event.kind) {
        case 'activate': return Object.keys(event).length === 3;
        case 'reserve': return Object.keys(event).length === 5;
        case 'finish': return Object.keys(event).length === 5;
        case 'release':
        case 'undo':
        case 'abandon':
        case 'freeze': return Object.keys(event).length === 3;
        default: return false;
    }
}
