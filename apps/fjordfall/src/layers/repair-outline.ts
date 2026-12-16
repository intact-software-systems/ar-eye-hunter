import { AREA, GRID_SIZE } from '../drawing/extrusion.ts';
import { composeDrawing, type Drawing } from './drawing-layers.ts';

function neighbours(i: number) {
    return [
        i % GRID_SIZE === 0 ? -1 : i - 1,
        i % GRID_SIZE === GRID_SIZE - 1 ? -1 : i + 1,
        i - GRID_SIZE,
        i + GRID_SIZE
    ];
}
// Use the same four-way connectivity as the paint bucket, including at canvas edges.
function exterior(grid: readonly number[]) {
    const seen = new Set<number>();
    const queue: number[] = [];
    function visit(i: number) {
        if (grid[i] === 0 && !seen.has(i)) {
            seen.add(i);
            queue.push(i);
        }
    }
    for (let i = 0; i < GRID_SIZE; i++) {
        visit(i);
        visit(AREA - 1 - i);
        visit(i * GRID_SIZE);
        visit((i + 1) * GRID_SIZE - 1);
    }
    for (const i of queue) {
        neighbours(i).forEach(visit);
    }
    return seen;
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
export function repairOutline(drawing: Drawing, id: string) {
    const layer = drawing.layers?.find((l) => l.id === id);
    const gaps: number[] = [];
    if (drawing.layers && (!layer?.visible || layer.locked)) {
        return { drawing, gaps, error: 'Select a visible, unlocked layer.' };
    }
    const original = layer?.grid ?? drawing.grid;
    const grid = original.slice();
    const outside = exterior(original);
    const candidates = original.map((ink, i) => !ink && outside.has(i) ? bridge(original, i) : 0);
    candidates.forEach((ink, i) => {
        if (ink && !neighbours(i).some((p) => candidates[p])) {
            grid[i] = ink;
        }
    });
    const remaining = exterior(grid);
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
