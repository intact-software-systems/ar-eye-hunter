import type { DrawingContribution } from '../drawing/drawing-event.ts';
import type { WorkshopRole } from './workshop-role.ts';

/** The role's drawing shows a finished stroke as the player's own, or no longer shows an undone one. */
export function isEditShown(role: WorkshopRole, edit: DrawingContribution, principalId: string): boolean {
    const strokes = role.getDrawing()?.state.strokes ?? [];
    const isShown = strokes.some((stroke) => stroke.strokeId === edit.strokeId && stroke.owner === principalId);
    return isShown === (edit.kind === 'finish');
}

/** The role's drawing holds a place for the stroke. */
export function isReserved(role: WorkshopRole, strokeId: string): boolean {
    const reservations = role.getDrawing()?.state.reservations ?? [];
    return reservations.some((reservation) => reservation.strokeId === strokeId);
}
