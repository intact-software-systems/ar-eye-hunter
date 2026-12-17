import { AREA } from '../drawing/extrusion.ts';
import { computeExterior, neighbours } from '../drawing/outline-regions.ts';
import { composeDrawing, type Drawing } from './drawing-layers.ts';

interface OutlineRepair {
    readonly drawing: Drawing;
    readonly gaps: readonly number[];
    readonly error: string;
}

export function repairOutline(drawing: Drawing, id: string): OutlineRepair {
    const layer = drawing.layers?.find((l) => l.id === id);
    const gaps: number[] = [];
    if (drawing.layers && (!layer?.visible || layer.locked)) {
        return { drawing, gaps, error: 'Select a visible, unlocked layer.' };
    }
    const original = layer?.grid ?? drawing.grid;
    const grid = original.slice();
    const outside = computeExterior(original);
    const candidates = original.map((ink, i) => !ink && outside.has(i) ? bridge(original, i) : 0);
    candidates.forEach((ink, i) => {
        if (ink && !neighbours(i).some((p) => candidates[p])) {
            grid[i] = ink;
        }
    });
    const remaining = computeExterior(grid);
    // Keep only bridges between open space and a newly enclosed pocket.
    grid.forEach((ink, i) => {
        if (original[i] === ink) {
            return;
        }
        const adjacent = neighbours(i);
        if (
            adjacent.some((p) => p < 0 || p >= AREA || remaining.has(p)) &&
            adjacent.some((p) => outside.has(p) && !remaining.has(p))
        ) {
            gaps.push(i);
        }
        else {
            grid[i] = 0;
        }
    });
    if (!gaps.length) {
        return { drawing, gaps, error: 'No single-pixel leaks found. Check for wider gaps or different colours.' };
    }
    const repaired = drawing.layers
        ? composeDrawing(drawing.layers.map((l) => l === layer ? { ...l, grid } : l))
        : { ...drawing, grid };
    return { drawing: repaired, gaps, error: '' };
}

function bridge(grid: readonly number[], i: number) {
    const [left, right, up, down] = neighbours(i).map((p) => grid[p]);
    if (left && left === right && !up && !down) {
        return left;
    }
    if (up && up === down && !left && !right) {
        return up;
    }
    return 0;
}
