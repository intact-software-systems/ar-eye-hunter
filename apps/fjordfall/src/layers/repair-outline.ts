import { computeOutlineGaps } from '../drawing/board/compute-outline-gaps.ts';
import { composeDrawing, type Drawing } from './drawing-layers.ts';

interface OutlineRepair {
    readonly drawing: Drawing;
    readonly gaps: readonly number[];
    readonly error: string;
}

export function repairOutline(drawing: Drawing, id: string): OutlineRepair {
    const layer = drawing.layers?.find((candidate) => candidate.id === id);
    if (drawing.layers && (!layer?.visible || layer.locked)) {
        return { drawing, gaps: [], error: 'Select a visible, unlocked layer.' };
    }
    const { grid, gaps } = computeOutlineGaps(layer?.grid ?? drawing.grid, 1, 'exterior');
    if (!gaps.length) {
        return { drawing, gaps, error: 'No single-pixel leaks found. Check for wider gaps or different colours.' };
    }
    const repaired = drawing.layers
        ? composeDrawing(drawing.layers.map((candidate) => candidate === layer ? { ...candidate, grid } : candidate))
        : { ...drawing, grid };
    return { drawing: repaired, gaps, error: '' };
}
