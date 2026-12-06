import { type DrawingReservation, type DrawingState, type DrawingStroke, DRAWING_APPEND_PUBLISHER, applyDrawingEvent, drawingEvent, emptyDrawing, isDropworksDrawingDocument, validDrawingInk } from '@shared/crdt/dropworks-drawing.ts';
import type { RallarCrdtJsonValue } from '@shared/crdt/crdt-types.ts';
import type { CrdtAppendPolicy } from '@shared-server/rallar-system/crdt/mutation/crdt-append-policy.ts';

export const dropworksAppendPolicy: CrdtAppendPolicy = {
    select(command) {
        if (!isDropworksDrawingDocument(command.document)) return null;
        const event = drawingEvent(command.update);
        const claims = event ? ['event:' + event.key] : [];
        if (event?.value.kind === 'reserve' && typeof event.value.strokeId === 'string') claims.push('stroke:' + event.value.strokeId);
        if (event?.value.kind === 'activate' && Array.isArray(event.value.seed)) {
            for (const stroke of event.value.seed) {
                if (stroke && typeof stroke === 'object' && 'strokeId' in stroke && typeof stroke.strokeId === 'string') claims.push('stroke:' + stroke.strokeId);
            }
        }
        return { publisherId: DRAWING_APPEND_PUBLISHER, claims, terminal: event?.value.kind === 'freeze' || event?.value.kind === 'abandon' };
    },
    project(command, projection, expectedSequence) {
        const event = drawingEvent(command.update);
        if (!event) return null;
        const previous = projection === null && expectedSequence === 0 ? emptyDrawing() : decodeDrawingProjection(projection);
        if (!previous) return null;
        if (previous.sequence !== expectedSequence) throw new TypeError('Drawing projection differs from its committed predecessor.');
        const next = applyDrawingEvent(previous, event.value, command.actor);
        // Every consumed event key and stroke ID also has its own immutable, indexed claim.
        return next ? JSON.stringify({ ...next, usedStrokeIds: [] }) : null;
    }
};

export function decodeDrawingProjection(projection: string | null): DrawingState | null {
    if (projection === null) return null;
    const item: RallarCrdtJsonValue = JSON.parse(projection);
    if (!item || typeof item !== 'object' || !('sequence' in item) || !Number.isSafeInteger(item.sequence) ||
        !Number.isSafeInteger(item.attempt) || Number(item.sequence) < 1 || Number(item.attempt) < 1 ||
        typeof item.frozen !== 'boolean' || typeof item.abandoned !== 'boolean' ||
        !Array.isArray(item.strokes) || !Array.isArray(item.reservations) ||
        item.strokes.length + item.reservations.length > 16 || !Array.isArray(item.usedStrokeIds) || item.usedStrokeIds.length ||
        !item.strokes.every(stroke => validDrawingInk(stroke) && typeof stroke.owner === 'string' && typeof stroke.strokeId === 'string') ||
        !item.reservations.every(reservation => reservation && typeof reservation === 'object' && 'sessionId' in reservation &&
            typeof reservation.sessionId === 'string' && typeof reservation.principalId === 'string' && typeof reservation.strokeId === 'string')) {
        throw new TypeError('Stored drawing projection is invalid.');
    }
    return {
        attempt: Number(item.attempt), sequence: Number(item.sequence), frozen: item.frozen, abandoned: item.abandoned,
        strokes: item.strokes as DrawingStroke[], reservations: item.reservations as DrawingReservation[], usedStrokeIds: []
    };
}
