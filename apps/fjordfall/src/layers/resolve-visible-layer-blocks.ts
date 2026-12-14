import { arrayEquals } from '@shared/repository/state-utils.ts';

import { AREA, type Sketch } from '../drawing/extrusion.ts';
import { composeDrawing, validDrawing, type Drawing } from './drawing-layers.ts';

interface LayerColumn {
    readonly drawing: Drawing | undefined;
    readonly sketch: Sketch;
    readonly sourcePixel: number;
    readonly column: readonly number[];
}

export function resolveVisibleLayerBlocks({ drawing, sketch, sourcePixel, column }: LayerColumn) {
    if (
        !drawing?.layers || sketch.depth !== drawing.depth || !arrayEquals(sketch.grid, drawing.grid) ||
        !validDrawing(drawing)
    ) {
        return column;
    }

    const { owners } = composeDrawing(drawing.layers, 'owners');
    // Edits elsewhere do not change the ownership of this column.
    for (let i = sourcePixel; i < owners.length; i += AREA) {
        if (Boolean(sketch.overrides[i] ?? sketch.grid[sourcePixel]) !== Boolean(owners[i])) {
            return column;
        }
    }

    // Increasing depth leaves the visible +Z block last, even after rounding.
    const owner = (block: number) => owners[sourcePixel + block - block % AREA];
    const visible = owner(column[column.length - 1]);
    return column.filter((block) => owner(block) === visible);
}
