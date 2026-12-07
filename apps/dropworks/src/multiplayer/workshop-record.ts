import type { RallarCrdtDurableUpdateRecord } from '@shared/crdt/crdt-durable-log.ts';
import type { RallarCrdtJsonValue, RallarCrdtUpdateEnvelope } from '@shared/crdt/crdt-types.ts';
import { applyDrawingEvent, drawingIdentifier, drawingObject, type DrawingSeat, type DrawingState } from '../drawing/drawing-model.ts';

export const DRAWING_UPDATE_BYTES = 64 * 1024;
export const BOARD_TYPE = 'dropworks-board-v1';
export const CONTRIBUTION_TYPE = 'dropworks-contribution-v1';

export function drawingEvent(update: RallarCrdtUpdateEnvelope) {
    const batch = update.payload;
    const operation = batch.operations[0];
    if (batch.encryption || batch.undo || batch.redo || batch.operations.length !== 1 ||
        operation?.kind !== 'map.set' || operation.path.length !== 1 || operation.path[0] !== 'events' ||
        !drawingIdentifier(operation.key) || !drawingObject(operation.value)) return null;
    return { key: operation.key, value: operation.value };
}

/** The board is writable only by the room owner. Its accepted entries carry
 * the identity and sequence the host read from authenticated contribution history. */
export function applyBoardEvent(state: DrawingState, entry: RallarCrdtJsonValue, owner: DrawingSeat): DrawingState | null {
    if (!drawingObject(entry)) return null;
    if (entry.kind !== 'accepted') {
        if (entry.kind === 'finish' || entry.kind === 'undo') return null;
        return applyDrawingEvent(state, entry, owner);
    }
    const source = entry.source;
    if (!drawingObject(source) || !drawingIdentifier(source.principalId) || !drawingIdentifier(source.sessionId) ||
        !drawingIdentifier(source.updateId) || typeof source.sequence !== 'number' || !Number.isSafeInteger(source.sequence) ||
        !drawingObject(entry.event) || (entry.event.kind !== 'finish' && entry.event.kind !== 'undo')) return null;
    const prior = state.contributions.find(value => value.principalId === source.principalId);
    if (source.sequence <= (prior?.sequence ?? 0)) return null;
    const actor = { principalId: source.principalId, sessionId: source.sessionId };
    const next = applyDrawingEvent(state, entry.event, actor);
    if (!next) return null;
    return { ...next, contributions: [...state.contributions.filter(value => value !== prior),
        { ...actor, updateId: source.updateId, sequence: source.sequence }] };
}

export function applyCommittedDrawingRecord(state: DrawingState, record: RallarCrdtDurableUpdateRecord): DrawingState | null {
    const event = drawingEvent(record.update);
    const sequence = record.append.appendSequence;
    if (!event || sequence !== state.sequence + 1) return null;
    const source = event.value.source;
    if (event.value.kind === 'accepted' && drawingObject(source) && typeof source.sequence === 'number' &&
        Number.isSafeInteger(source.sequence) && source.sequence > 0) {
        const prior = state.contributions.find(value => value.principalId === source.principalId);
        // A replaced host can have already committed the same evidence before
        // losing its acknowledgement. Advance only the physical history cursor.
        if (prior && (source.sequence < prior.sequence ||
            (source.sequence === prior.sequence && source.updateId === prior.updateId))) return { ...state, sequence };
    }
    return applyBoardEvent(state, event.value, record.append);
}
