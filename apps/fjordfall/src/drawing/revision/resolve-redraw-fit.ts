import type { Drawing } from '../../layers/drawing-layers.ts';
import { computeStroke } from '../board/stroke.ts';
import {
    computeVolume,
    GRID_SIZE,
    MAX_DEPTH,
    type Sketch
} from '../extrusion.ts';
import { geometricForms, type GeometricForm } from '../forms/geometric-forms.ts';
import { computeExterior } from '../outline-regions.ts';

interface RedrawFit {
    readonly name: GeometricForm['name'];
    readonly sketch: Sketch | undefined;
}

export function resolveRedrawFit(before: Sketch, source: Drawing, change: Drawing): RedrawFit | undefined {
    const { minX, maxX, minRow, maxRow } = computeVolume(source);
    if (maxX - minX < MAX_DEPTH || maxX - minX !== maxRow - minRow) {
        return;
    }
    // Automatic fills live only in the model. Recover the chosen ink before comparing the two grids.
    const centre = Math.ceil((minRow + maxRow) / 2) * GRID_SIZE + Math.ceil((minX + maxX) / 2);
    function filled(drawing: Drawing) {
        if (source.grid[centre] || drawing.grid[centre] || computeExterior(drawing.grid).has(centre)) {
            return drawing;
        }
        const grid = computeStroke(drawing.grid, { tool: 'Fill', points: [centre], ink: before.grid[centre] });
        return { ...drawing, grid };
    }
    const base = filled(source);
    const original = geometricForms(base).forms.find(({ fittedFrom, sketch }) =>
        fittedFrom && sketch.grid.every((ink, pixel) => ink === before.grid[pixel])
    );
    if (!original) {
        return;
    }
    const redraw = filled(change);
    if (
        source.layers || change.layers || base.grid.some((ink, pixel) => Boolean(ink) !== Boolean(redraw.grid[pixel]))
    ) {
        return { name: original.name, sketch: undefined };
    }
    const next = geometricForms(redraw).forms.find(({ name }) => name === original.name);
    return { name: original.name, sketch: next?.sketch };
}
