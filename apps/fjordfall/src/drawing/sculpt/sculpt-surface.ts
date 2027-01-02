import {
    adjacentCell,
    AREA,
    type Sketch
} from '../extrusion.ts';
import { applySculpt } from './apply-sculpt.ts';
import {
    columnEdits,
    type ColumnEdit,
    type SurfaceColumns
} from './column-edits.ts';

interface SculptSurfaceInput extends SurfaceColumns {
    readonly sketch: Sketch;
}

export function sculptSurface(input: SculptSurfaceInput): Sketch | string {
    const { sketch, stroke, volume } = input;
    const face = stroke.hits[0].face;
    const axis = Math.floor(face / 2);
    const edits = new Map<number, number>();
    let before = 0, after = 0;
    let clipped = false;
    function extend({ start, outward, delta, ink }: ColumnEdit) {
        let cell = start;
        for (let step = 0; step < Math.abs(delta); step++) {
            if (delta > 0) {
                cell = axis === 2 ? cell + (outward === 4 ? -AREA : AREA) : adjacentCell(cell, outward);
                if (axis !== 2 && cell < 0) {
                    return 'Outside the grid. Choose a smaller strength.';
                }
                if (volume.cells[cell]) {
                    break;
                }
                const layer = Math.floor(cell / AREA);
                if (
                    stroke.depthBudget !== undefined &&
                    (layer < -stroke.depthBudget || layer >= sketch.depth + stroke.depthBudget)
                ) {
                    clipped = true;
                    break;
                }
                before = Math.max(before, -layer);
                after = Math.max(after, layer + 1 - sketch.depth);
                edits.set(cell, ink);
            }
            else {
                edits.set(cell, 0);
                cell = adjacentCell(cell, outward ^ 1);
            }
        }
    }
    for (const edit of columnEdits(input)) {
        const error = extend(edit);
        if (error) {
            return error;
        }
    }
    if (clipped && !edits.size) {
        return volume.hidden
            ? 'Hidden edits limit depth. Turn and pull from an edge.'
            : 'This side is full. Turn and pull from an edge.';
    }
    return applySculpt({ sketch, volume, edits, symmetric: stroke.mirror === 'Depth' && axis === 2, before, after });
}
